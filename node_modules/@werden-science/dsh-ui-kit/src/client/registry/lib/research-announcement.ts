/**
 * 科研工作台「公告与版本更新」数据契约、纯函数与本地公告源。
 *
 * 设计目标：
 * - 只描述数据，不绑定任何网络实现：本地模块、静态 JSON（`createStaticResearchAnnouncementSource`）、
 *   宿主桥或远端接口都实现同一个 `ResearchAnnouncementLoader`，随时可以替换。
 * - 不伪造上线内容：默认本地公告为空列表（面板显示空态）；`sampleResearchAnnouncements`
 *   只用于测试、组件画廊与截图，id 一律带 `sample-` 前缀。
 * - 已读状态只是本机 id 集合（localStorage 或宿主受控传入），不含用户身份与内容。
 */

/** 公告类型：官方公告 / 版本更新 / 外部链接。 */
export type ResearchAnnouncementType = "announcement" | "release" | "link"

/** 发布通道标识：`Stable`（稳定版）/ `Next`（下一版本预览）。 */
export type ResearchAnnouncementChannel = "stable" | "next"

/** 单条公告。`publishedAt` 为 ISO 8601 日期（YYYY-MM-DD）或带时间的 ISO 时间戳。 */
export interface ResearchAnnouncement {
  /** 稳定且唯一的 id（已读状态与去重都以它为准）。 */
  id: string
  type: ResearchAnnouncementType
  title: string
  /** 列表摘要；缺省时列表回退展示 `body`。 */
  summary?: string
  /** 正文；在面板内点击条目展开阅读。 */
  body?: string
  /** ISO 8601 日期或时间戳，例如 `"2026-12-25"`。 */
  publishedAt: string
  /** 可选外链，仅接受 http/https；由系统浏览器打开。 */
  url?: string
  /** 置顶：排在最前，其余按发布日期倒序。 */
  pinned?: boolean
  /** 发布通道（版本更新常用）：`Stable` / `Next`；缺省不显示通道标识。 */
  channel?: ResearchAnnouncementChannel
  /** 版本号（版本更新常用），例如 `"0.1.0-r5"`；缺省不展示。 */
  version?: string
  /** 当前安装版本低于该 Stable 时为 true；点击后进入更新确认，而不是只展开说明。 */
  updateAvailable?: boolean
  /** false 表示版本已知但 GitHub Release 正文暂时无法获取。 */
  notesAvailable?: boolean
}

/** 公告源附带的加载状态：降级 / 离线缓存必须显式标出，不能伪装成当前发布。 */
export interface ResearchAnnouncementFeedStatus {
  degraded: boolean
  cached: boolean
  reason: string | null
}

/**
 * 可替换的数据加载器。同步返回数组或 Promise 均可；抛出/拒绝时面板显示失败态并允许重试。
 * 面板会传入 `AbortSignal`：数据源应在卸载/切换/刷新时中止进行中的请求。
 */
export type ResearchAnnouncementLoader = (
  signal?: AbortSignal,
  options?: { refresh?: boolean }
) =>
  | readonly ResearchAnnouncement[]
  | ResearchAnnouncementFeedResult
  | Promise<readonly ResearchAnnouncement[] | ResearchAnnouncementFeedResult>

/** 数据源既可以只返回条目，也可以同时返回降级/缓存状态。 */
export interface ResearchAnnouncementFeedResult {
  items: readonly ResearchAnnouncement[]
  degraded?: boolean
  cached?: boolean
  reason?: string | null
}

/** 公告数据源：宿主可以替换为远端、版本更新或宿主桥数据源。 */
export interface ResearchAnnouncementSource {
  /** 稳定标识（如 `"local"` / `"releases"`），仅用于调试与无障碍描述。 */
  id?: string
  load: ResearchAnnouncementLoader
}

/** 顶栏 / 公告中心共用的可选项。 */
export interface ResearchAnnouncementFeedOptions {
  /** 直接传入的公告列表（受控，优先于 `source`）。传入后不再调用数据源。 */
  items?: readonly ResearchAnnouncement[]
  /** 数据源；缺省使用本地公告数据源（默认空列表）。请传稳定引用（模块常量 / useMemo），避免每次渲染都重新加载。 */
  source?: ResearchAnnouncementSource
  /** 受控已读 id 列表；缺省由组件读写本地存储。 */
  readIds?: readonly string[]
  /** 已读 id 变化回调（打开、展开或全部已读时触发）。 */
  onReadIdsChange?: (ids: string[]) => void
  /** 本地已读状态存储 key；传 `null` 关闭本地持久化（通常配合受控 `readIds`）。 */
  storageKey?: string | null
  /** 打开外链的回调；缺省 `window.open(url, "_blank", "noopener,noreferrer")`。宿主应在这里调用系统浏览器。 */
  onOpenLink?: (url: string) => void
  /** 点击可更新的版本通知时进入既有「关于与更新」确认流；不会自动安装。 */
  onStartUpdate?: (item: ResearchAnnouncement) => void
  /** 面板标题，默认「公告与版本更新」。 */
  title?: string
}

/** `ResearchTopbarProps.announcements` / `ResearchWorkbenchProps.announcements` 的取值；`false` 表示隐藏入口。 */
export type ResearchAnnouncementConfig = false | ResearchAnnouncementFeedOptions

export const RESEARCH_ANNOUNCEMENT_TYPES: readonly ResearchAnnouncementType[] = [
  "announcement",
  "release",
  "link",
]

export const RESEARCH_ANNOUNCEMENT_TYPE_LABELS: Record<ResearchAnnouncementType, string> = {
  announcement: "公告",
  release: "版本更新",
  link: "链接",
}

/** 通道标识文案；与发布与运维约定一致，直接展示 `Stable` / `Next`。 */
export const RESEARCH_ANNOUNCEMENT_CHANNEL_LABELS: Record<ResearchAnnouncementChannel, string> = {
  stable: "Stable",
  next: "Next",
}

export const RESEARCH_ANNOUNCEMENT_TITLE = "公告与版本更新"

/** 本机已读记录的默认 localStorage key。 */
export const RESEARCH_ANNOUNCEMENT_STORAGE_KEY = "werden.research.announcements.read.v1"

const ISO_DATE_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/

function pad2(value: number): string {
  return String(value).padStart(2, "0")
}

/** 把 `publishedAt` 解析为可比较的毫秒时间戳；无效返回 `null`。 */
export function announcementTimestamp(publishedAt: string): number | null {
  if (typeof publishedAt !== "string") return null
  const value = publishedAt.trim()
  if (!value) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * 展示用日期（`YYYY-MM-DD`）。ISO 日期前缀优先按字面日期展示，避免时区换算把
 * 「2026-12-25」显示成前一天；其余 ISO 时间戳按 UTC 日期输出。无效返回空串。
 */
export function formatAnnouncementDate(publishedAt: string): string {
  if (typeof publishedAt !== "string") return ""
  const value = publishedAt.trim()
  const match = ISO_DATE_PREFIX_RE.exec(value)
  if (match) {
    const month = Number(match[2])
    const day = Number(match[3])
    const time = Date.parse(value)
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && Number.isFinite(time)) {
      return `${match[1]}-${match[2]}-${match[3]}`
    }
  }
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return ""
  const date = new Date(time)
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}

/** 校验并返回安全的 http/https 外链；其余协议（javascript:、data:、file: 等）一律拒绝。 */
export function safeAnnouncementUrl(raw: string | undefined | null): string | null {
  if (typeof raw !== "string") return null
  const value = raw.trim()
  if (!value) return null
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
    return value
  } catch {
    return null
  }
}

function cleanText(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined
  const value = raw.trim()
  return value.length > 0 ? value : undefined
}

function isAnnouncementType(value: unknown): value is ResearchAnnouncementType {
  return (
    typeof value === "string" &&
    (RESEARCH_ANNOUNCEMENT_TYPES as readonly string[]).includes(value)
  )
}

function isAnnouncementChannel(value: unknown): value is ResearchAnnouncementChannel {
  return value === "stable" || value === "next"
}

function compareAnnouncements(a: ResearchAnnouncement, b: ResearchAnnouncement): number {
  const pinnedDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
  if (pinnedDiff !== 0) return pinnedDiff
  const ta = announcementTimestamp(a.publishedAt) ?? Number.NEGATIVE_INFINITY
  const tb = announcementTimestamp(b.publishedAt) ?? Number.NEGATIVE_INFINITY
  if (ta !== tb) return tb - ta
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** 清洗并排序（置顶优先，其次发布日期倒序，最后按 id 字典序保证稳定）。不修改入参。 */
export function normalizeResearchAnnouncements(input: unknown): ResearchAnnouncement[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<string>()
  const out: ResearchAnnouncement[] = []
  for (const raw of input) {
    if (raw === null || typeof raw !== "object") continue
    const record = raw as Record<string, unknown>
    const id = cleanText(record.id)
    const title = cleanText(record.title)
    const publishedAt = cleanText(record.publishedAt)
    if (!id || !title || !publishedAt || seen.has(id)) continue
    if (!isAnnouncementType(record.type)) continue
    if (announcementTimestamp(publishedAt) === null) continue
    seen.add(id)
    const summary = cleanText(record.summary)
    const body = cleanText(record.body)
    const url = safeAnnouncementUrl(
      typeof record.url === "string" ? record.url : undefined
    )
    // 未知通道值忽略而不是丢弃整条公告：内容仍可见，只是不显示通道标识。
    const channel = isAnnouncementChannel(record.channel) ? record.channel : undefined
    const version = cleanText(record.version)
    out.push({
      id,
      type: record.type,
      title,
      publishedAt,
      ...(summary ? { summary } : {}),
      ...(body ? { body } : {}),
      ...(url ? { url } : {}),
      ...(record.pinned === true ? { pinned: true } : {}),
      ...(channel ? { channel } : {}),
      ...(version ? { version } : {}),
      ...(record.updateAvailable === true ? { updateAvailable: true } : {}),
      ...(record.notesAvailable === false ? { notesAvailable: false } : {}),
    })
  }
  return out.sort(compareAnnouncements)
}

/** 公告 JSON 文稿：裸数组，或带 `items` 的对象（可附 `version`）。 */
export interface ResearchAnnouncementManifest {
  version?: number
  items: readonly ResearchAnnouncement[]
}

/**
 * 解析数据源返回值（裸数组或 `{ items }` 文稿）。
 * 结构不合法的整份文稿会抛出错误，让面板进入失败态（并允许重试），而不是伪装成「暂无公告」。
 */
export function parseResearchAnnouncementFeed(input: unknown): ResearchAnnouncement[] {
  return parseResearchAnnouncementFeedResult(input).items
}

/** 解析条目，并读取 degraded / cached / reason；缺省视为在线且非缓存。 */
export function parseResearchAnnouncementFeedResult(input: unknown): {
  items: ResearchAnnouncement[]
  status: ResearchAnnouncementFeedStatus
} {
  const status: ResearchAnnouncementFeedStatus = { degraded: false, cached: false, reason: null }
  if (Array.isArray(input)) return { items: normalizeResearchAnnouncements(input), status }
  if (input !== null && typeof input === "object") {
    const record = input as { items?: unknown; degraded?: unknown; cached?: unknown; reason?: unknown }
    if (Array.isArray(record.items)) {
      return {
        items: normalizeResearchAnnouncements(record.items),
        status: {
          degraded: record.degraded === true,
          cached: record.cached === true,
          reason: typeof record.reason === "string" && record.reason.trim() ? record.reason.trim() : null,
        },
      }
    }
  }
  throw new Error("invalid announcement feed: expected an array or { items: [] }")
}

/** 解析本机已读 id 列表（容错：非数组、坏 JSON、非字符串项都按空/忽略处理）。 */
export function parseReadAnnouncementIds(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const ids = parsed.filter(
      (value): value is string => typeof value === "string" && value.length > 0
    )
    return [...new Set(ids)]
  } catch {
    return []
  }
}

/** 序列化已读 id 列表（去重并排序，保证同一集合写入结果稳定）。 */
export function serializeReadAnnouncementIds(ids: readonly string[]): string {
  const unique = [...new Set(ids.filter((id) => typeof id === "string" && id.length > 0))].sort()
  return JSON.stringify(unique)
}

/** 未读公告 id（保持传入顺序）。 */
export function getUnreadAnnouncementIds(
  items: readonly ResearchAnnouncement[],
  readIds: readonly string[]
): string[] {
  const read = new Set(readIds)
  return items.filter((item) => !read.has(item.id)).map((item) => item.id)
}

/** 未读条数。 */
export function countUnreadAnnouncements(
  items: readonly ResearchAnnouncement[],
  readIds: readonly string[]
): number {
  const read = new Set(readIds)
  let count = 0
  for (const item of items) {
    if (!read.has(item.id)) count += 1
  }
  return count
}

/** 可注入的最小存储接口（`window.localStorage` 满足它）。 */
export interface AnnouncementStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** 读取已读 id；存储不可用（隐私模式、沙箱 iframe、配额）时返回空数组而不抛错。 */
export function readAnnouncementReadIds(
  storage: AnnouncementStorageLike | null | undefined,
  key: string
): string[] {
  if (!storage || !key) return []
  try {
    return parseReadAnnouncementIds(storage.getItem(key))
  } catch {
    return []
  }
}

/** 写入已读 id；失败时静默忽略（已读状态仍保留在内存里）。 */
export function writeAnnouncementReadIds(
  storage: AnnouncementStorageLike | null | undefined,
  key: string,
  ids: readonly string[]
): void {
  if (!storage || !key) return
  try {
    storage.setItem(key, serializeReadAnnouncementIds(ids))
  } catch (_storageUnavailable) {
    // 隐私模式或配额限制：忽略持久化失败。
  }
}

/**
 * 本地公告数据（可替换）。
 *
 * 默认保持空列表：官方公告内容尚未由科研智能体负责人确认接入前，不伪造上线内容，
 * 面板展示空态。接入真实内容时三选一：
 *   1. 直接替换这里的列表（静态维护）；
 *   2. 宿主通过 `announcements.source` 注入远端/宿主桥数据源；
 *   3. 宿主通过 `announcements.items` 传入受控列表。
 */
export const localResearchAnnouncements: readonly ResearchAnnouncement[] = Object.freeze([])

/** 本地公告数据源（默认数据源）。 */
export const localResearchAnnouncementSource: ResearchAnnouncementSource = Object.freeze({
  id: "local",
  load: () => localResearchAnnouncements,
})

/** 同源静态 JSON 公告源的选项。 */
export interface StaticResearchAnnouncementSourceOptions {
  /** 同源静态 JSON 地址，例如宿主桥的 `/werden/api/announcements`。 */
  url: string
  /** 可注入的 fetch 实现（测试用）；缺省使用全局 `fetch`。 */
  fetchImpl?: typeof fetch
  /** 数据源标识，默认 `"static-json"`。 */
  id?: string
}

/**
 * 创建同源静态 JSON 公告源：`GET url` → 解析裸数组或 `{ version?, items: [] }` 文稿。
 *
 * - 非 2xx、非 JSON、结构不合法都会抛出，让面板显示失败态并允许重试；空 `items` 才是空态。
 * - 同源 cookie 随请求发送（`credentials: "same-origin"`），不访问第三方域名。
 * - 返回值是稳定的数据源对象，可放在模块级常量里直接传给 `announcements.source`。
 */
export function createStaticResearchAnnouncementSource(
  options: StaticResearchAnnouncementSourceOptions
): ResearchAnnouncementSource {
  const { url, fetchImpl, id = "static-json" } = options
  return {
    id,
    load: async (signal, loadOptions) => {
      const fetcher: typeof fetch =
        fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
      if (typeof globalThis.fetch !== "function" && fetchImpl === undefined) {
        throw new Error("announcement source: fetch is unavailable")
      }
      const response = await fetcher(url, {
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          ...(loadOptions?.refresh ? { "X-Werden-Announcements-Refresh": "1" } : {}),
        },
        cache: "no-store",
        ...(signal ? { signal } : {}),
      })
      if (!response.ok) {
        throw new Error(`announcement source request failed: ${response.status}`)
      }
      const payload: unknown = await response.json()
      const parsed = parseResearchAnnouncementFeedResult(payload)
      return {
        items: parsed.items,
        degraded: parsed.status.degraded,
        cached: parsed.status.cached,
        reason: parsed.status.reason,
      }
    },
  }
}

/**
 * 演示样例（仅用于测试、组件画廊与截图，**不是上线内容**）。
 * 运行时不要接入；如果未来需要真实数据，请改 `localResearchAnnouncements` 或注入数据源。
 */
export const sampleResearchAnnouncements: readonly ResearchAnnouncement[] = Object.freeze([
  Object.freeze({
    id: "sample-release-announcement-center",
    type: "release" as const,
    channel: "stable" as const,
    title: "工作台新增公告与版本更新入口",
    summary: "顶栏右侧新增公告铃铛：可查看官方公告、版本更新与外部链接，并记录已读状态。",
    body: "点击顶栏右侧的铃铛即可展开公告面板。未读公告会显示提示点；打开条目或点击「全部已读」后，已读状态会保存在本机。",
    publishedAt: "2026-12-25",
    pinned: true,
  }),
  Object.freeze({
    id: "sample-announcement-workbench-tour",
    type: "announcement" as const,
    title: "科研工作台使用说明",
    summary: "了解课题、对话、画布、素材库与右侧详情栏的基本用法。",
    body: "左栏管理课题与功能入口；中栏在「对话 / 画布」之间切换；右栏详情栏可随时收起或展开。更多说明见官方文档。",
    publishedAt: "2026-12-20",
  }),
  Object.freeze({
    id: "sample-link-werden-science",
    type: "link" as const,
    title: "Werden Science 项目仓库",
    summary: "在系统浏览器中打开项目主页。",
    publishedAt: "2026-12-18",
    url: "https://github.com/YangAeronautics/Werden-Science",
  }),
])
