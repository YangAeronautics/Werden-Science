"use client"

/**
 * 科研工作台公告中心：顶栏右侧的公告铃铛 + 公告面板。
 *
 * 形态参考 BoardUI `announcement`（MIT）的卡片解剖（图标 / 标题 / 描述 / 关闭 / 操作），
 * 但未直接引入其源码：上游只是静态侧栏卡片，且依赖 `motion`、`@remixicon/react`
 * 与 BoardUI 私有令牌（`text-body-medium`、`bg-background-primary-default` 等）。
 * 这里改用 Agent-UI 的 Popover / Button / OKLCH 语义令牌重写，并补齐未读、已读、
 * 空态、加载/失败态、置顶、Next / Stable 通道标识、外链与键盘/移动端行为。
 *
 * 无障碍：
 * - 触发器是带 `aria-label` 的按钮，未读条数写进 aria-label；面板为 Radix Popover 对话框，
 *   以标题 id 作为 `aria-labelledby`，Esc / 点外关闭并把焦点还给触发器（Radix 行为）。
 * - 条目是原生 button，展开正文用 `aria-expanded` / `aria-controls` 关联；未读/已读状态
 *   同时用视觉圆点与 sr-only 文本表达。
 */

import * as React from "react"
import {
  AlertCircleIcon,
  BellIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  LinkIcon,
  MegaphoneIcon,
  PinIcon,
  RefreshCwIcon,
  RocketIcon,
  XIcon,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"

import { cn } from "../../../lib/utils.ts"
import {
  RESEARCH_ANNOUNCEMENT_CHANNEL_LABELS,
  RESEARCH_ANNOUNCEMENT_STORAGE_KEY,
  RESEARCH_ANNOUNCEMENT_TITLE,
  RESEARCH_ANNOUNCEMENT_TYPE_LABELS,
  countUnreadAnnouncements,
  formatAnnouncementDate,
  localResearchAnnouncementSource,
  normalizeResearchAnnouncements,
  parseResearchAnnouncementFeedResult,
  readAnnouncementReadIds,
  safeAnnouncementUrl,
  writeAnnouncementReadIds,
  type AnnouncementStorageLike,
  type ResearchAnnouncement,
  type ResearchAnnouncementChannel,
  type ResearchAnnouncementFeedOptions,
  type ResearchAnnouncementFeedStatus,
  type ResearchAnnouncementType,
} from "../../../lib/research-announcement.ts"
import { Button } from "../../../ui/button.tsx"
import { Popover, PopoverContent, PopoverTrigger } from "../../../ui/popover.tsx"

const TYPE_META: Record<
  ResearchAnnouncementType,
  { icon: LucideIcon; chipClassName: string }
> = {
  announcement: {
    icon: MegaphoneIcon,
    chipClassName: "bg-primary/10 text-primary ring-primary/20",
  },
  release: {
    icon: RocketIcon,
    chipClassName: "bg-success/12 text-success ring-success/25",
  },
  link: {
    icon: LinkIcon,
    chipClassName: "bg-info/12 text-info ring-info/25",
  },
}

/**
 * 发布通道标识。使用实色语义底 + 对应前景色，保证亮/暗皮肤下的对比度；
 * 不依赖具体色相类或硬编码颜色。
 */
const CHANNEL_CHIP_CLASS: Record<ResearchAnnouncementChannel, string> = {
  stable: "bg-success text-success-foreground ring-success/30",
  next: "bg-warning text-warning-foreground ring-warning/30",
}

function getBrowserStorage(): AnnouncementStorageLike | null {
  if (typeof window === "undefined") return null
  try {
    return window.localStorage ?? null
  } catch {
    return null
  }
}

function hasBody(item: ResearchAnnouncement): boolean {
  return typeof item.body === "string" && item.body.trim().length > 0
}

function openExternalUrl(url: string, onOpenLink?: (url: string) => void): void {
  const safe = safeAnnouncementUrl(url)
  if (!safe) return
  if (onOpenLink) {
    onOpenLink(safe)
    return
  }
  if (typeof window !== "undefined" && typeof window.open === "function") {
    window.open(safe, "_blank", "noopener,noreferrer")
  }
}

function AnnouncementLoading() {
  return (
    <div
      data-slot="announcement-loading"
      role="status"
      aria-live="polite"
      className="flex flex-col gap-2 p-3"
    >
      <span className="sr-only">正在加载公告…</span>
      {[0, 1, 2].map((row) => (
        <div
          key={row}
          aria-hidden
          className="flex flex-col gap-2 rounded-md border border-border/60 p-3"
        >
          <span className="flex items-center gap-2">
            <span className="h-5 w-14 rounded-md bg-muted" />
            <span className="h-3 w-16 rounded-sm bg-muted" />
          </span>
          <span className="h-3.5 w-3/4 rounded-sm bg-muted" />
          <span className="h-3 w-full rounded-sm bg-muted" />
        </div>
      ))}
    </div>
  )
}

function AnnouncementEmpty() {
  return (
    <div
      data-slot="announcement-empty"
      className="flex flex-col items-center justify-center gap-1.5 px-4 py-8 text-center"
    >
      <span
        aria-hidden
        className="flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground"
      >
        <BellIcon className="size-4" strokeWidth={1.5} />
      </span>
      <p className="text-sm font-medium text-foreground">暂无公告</p>
      <p className="text-xs leading-5 text-muted-foreground">
        有新公告或版本更新时会显示在这里。
      </p>
    </div>
  )
}

function AnnouncementError({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  return (
    <div
      data-slot="announcement-error"
      role="alert"
      className="flex flex-col items-center justify-center gap-1.5 px-4 py-7 text-center"
    >
      <span
        aria-hidden
        className="flex size-9 items-center justify-center rounded-full bg-destructive/10 text-destructive"
      >
        <AlertCircleIcon className="size-4" strokeWidth={1.5} />
      </span>
      <p className="text-sm font-medium text-foreground">公告加载失败</p>
      <p className="text-xs leading-5 text-muted-foreground">{message}</p>
      <Button
        type="button"
        variant="outline"
        size="xs"
        data-slot="announcement-retry"
        onClick={onRetry}
      >
        重新加载
      </Button>
    </div>
  )
}

export interface ResearchAnnouncementCenterProps extends ResearchAnnouncementFeedOptions {
  /** 受控展开状态；省略时组件自管。 */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** 触发器（铃铛）额外类名；默认已按顶栏 28px 图标按钮样式对齐。 */
  triggerClassName?: string
  /** 面板额外类名。 */
  contentClassName?: string
}

/**
 * 顶栏公告入口。`items` 受控列表优先；否则调用 `source.load`（缺省为本地空数据源）。
 * 未读 = 公告 id 不在已读集合中；已读集合默认写入 localStorage（`storageKey` 可改，
 * 传 `null` 关闭持久化并用 `readIds` 受控）。
 */
function ResearchAnnouncementCenter({
  items,
  source,
  readIds,
  onReadIdsChange,
  storageKey,
  onOpenLink,
  onStartUpdate,
  title,
  open: openProp,
  onOpenChange,
  triggerClassName,
  contentClassName,
}: ResearchAnnouncementCenterProps) {
  const baseId = React.useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const headingId = `announcement-heading-${baseId}`

  const panelTitle = title ?? RESEARCH_ANNOUNCEMENT_TITLE
  const controlled = items !== undefined
  const resolvedStorageKey =
    storageKey === null ? null : (storageKey ?? RESEARCH_ANNOUNCEMENT_STORAGE_KEY)

  // ---- 展开 / 收起 ----
  const [internalOpen, setInternalOpen] = React.useState(false)
  const open = openProp ?? internalOpen
  const [reloadTick, setReloadTick] = React.useState(0)
  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      if (openProp === undefined) setInternalOpen(next)
      onOpenChange?.(next)
      // 再次打开面板时强制刷新，这样稍后编辑的 GitHub Release 正文会出现在铃铛里。
      if (next && !controlled) setReloadTick((tick) => tick + 1)
    },
    [openProp, onOpenChange, controlled]
  )

  // ---- 数据源（未传 items 时） ----
  const activeSource = source ?? localResearchAnnouncementSource
  const sourceLoad = activeSource.load
  const sourceId = activeSource.id
  const [loaded, setLoaded] = React.useState<readonly ResearchAnnouncement[] | null>(null)
  const [feedStatus, setFeedStatus] = React.useState<ResearchAnnouncementFeedStatus>({
    degraded: false,
    cached: false,
    reason: null,
  })
  const [loading, setLoading] = React.useState(!controlled)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const refreshOnLoad = reloadTick > 0

  React.useEffect(() => {
    if (controlled) return
    let active = true
    const controller = new AbortController()
    setLoading(true)
    Promise.resolve()
      .then(() => sourceLoad(controller.signal, refreshOnLoad ? { refresh: true } : undefined))
      .then((result) => {
        if (!active) return
        // 数据源可返回裸数组、`{ items }` 文稿，或带 degraded/cached 的运行时 feed。
        const parsed = parseResearchAnnouncementFeedResult(result)
        setLoaded(parsed.items)
        setFeedStatus(parsed.status)
        setLoadError(null)
        setLoading(false)
      })
      .catch(() => {
        if (!active || controller.signal.aborted) return
        setLoaded([])
        setLoadError("请检查网络或数据源后重试。")
        setLoading(false)
      })
    return () => {
      active = false
      // 卸载 / 切换数据源 / 刷新时中止慢请求，避免旧结果覆盖新数据源。
      controller.abort()
    }
  }, [controlled, sourceLoad, sourceId, reloadTick, refreshOnLoad])

  const all = React.useMemo(
    () => (controlled ? normalizeResearchAnnouncements(items) : (loaded ?? [])),
    [controlled, items, loaded]
  )
  const isLoading = controlled ? false : loading
  const errorMessage = controlled ? null : loadError

  // ---- 已读状态 ----
  const [storedReadIds, setStoredReadIds] = React.useState<string[]>([])
  React.useEffect(() => {
    if (readIds !== undefined || resolvedStorageKey === null) return
    setStoredReadIds(readAnnouncementReadIds(getBrowserStorage(), resolvedStorageKey))
  }, [readIds, resolvedStorageKey])

  const resolvedReadIds = readIds ?? storedReadIds
  const unreadCount = countUnreadAnnouncements(all, resolvedReadIds)

  const applyReadIds = React.useCallback(
    (nextIds: string[]) => {
      if (readIds === undefined) {
        setStoredReadIds(nextIds)
        if (resolvedStorageKey !== null) {
          writeAnnouncementReadIds(getBrowserStorage(), resolvedStorageKey, nextIds)
        }
      }
      onReadIdsChange?.(nextIds)
    },
    [readIds, resolvedStorageKey, onReadIdsChange]
  )

  const markRead = React.useCallback(
    (id: string) => {
      if (resolvedReadIds.includes(id)) return
      applyReadIds([...resolvedReadIds, id])
    },
    [resolvedReadIds, applyReadIds]
  )

  const markAllRead = React.useCallback(() => {
    if (unreadCount === 0) return
    applyReadIds([...new Set([...resolvedReadIds, ...all.map((item) => item.id)])])
  }, [unreadCount, applyReadIds, resolvedReadIds, all])

  // ---- 展开正文 ----
  const [expandedId, setExpandedId] = React.useState<string | null>(null)

  const activateItem = (item: ResearchAnnouncement) => {
    markRead(item.id)
    if (item.type === "release" && item.updateAvailable && onStartUpdate) {
      onStartUpdate(item)
      handleOpenChange(false)
      return
    }
    if (hasBody(item)) {
      setExpandedId((prev) => (prev === item.id ? null : item.id))
      return
    }
    if (item.url) openExternalUrl(item.url, onOpenLink)
  }

  const listState = isLoading
    ? all.length === 0
      ? "loading"
      : "ready"
    : errorMessage
      ? "error"
      : all.length === 0
        ? "empty"
        : "ready"

  const summaryLine =
    listState === "loading"
      ? "正在加载…"
      : listState === "error"
        ? "加载失败"
        : all.length === 0
          ? "暂无公告与更新"
          : unreadCount > 0
            ? `${unreadCount} 条未读 · 共 ${all.length} 条`
            : `共 ${all.length} 条 · 全部已读`

  const triggerLabel = unreadCount > 0 ? `${panelTitle}，${unreadCount} 条未读` : panelTitle

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="announcement-trigger"
          aria-label={triggerLabel}
          title={panelTitle}
          className={cn(
            "relative flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/75 outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring/50 motion-reduce:transition-none",
            triggerClassName
          )}
        >
          <BellIcon aria-hidden strokeWidth={1.5} className="size-3.5" />
          {unreadCount > 0 ? (
            <span
              data-slot="announcement-unread-dot"
              aria-hidden
              className="absolute end-1 top-1 size-1.5 rounded-full bg-primary ring-2 ring-sidebar"
            />
          ) : null}
        </button>
      </PopoverTrigger>

      <PopoverContent
        side="bottom"
        align="end"
        sideOffset={6}
        collisionPadding={8}
        aria-labelledby={headingId}
        data-slot="announcement-panel"
        className={cn(
          "w-[min(22rem,calc(100vw-1rem))] max-w-[calc(100vw-1rem)] gap-0 overflow-hidden p-0",
          contentClassName
        )}
      >
        <div
          data-slot="announcement-header"
          className="flex items-center gap-1.5 border-b border-border/60 px-3 py-2"
        >
          <span
            aria-hidden
            className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"
          >
            <BellIcon className="size-3.5" strokeWidth={1.5} />
          </span>
          <div className="min-w-0 flex-1">
            <h2
              id={headingId}
              data-slot="announcement-title"
              className="truncate text-sm leading-5 font-semibold text-foreground"
            >
              {panelTitle}
            </h2>
            <p
              data-slot="announcement-summary"
              aria-live="polite"
              className="truncate text-xs leading-4 text-muted-foreground tabular-nums"
            >
              {summaryLine}
            </p>
          </div>
          {controlled ? null : (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="刷新公告"
              title="刷新公告"
              data-slot="announcement-refresh"
              className="shrink-0"
              disabled={isLoading}
              onClick={() => setReloadTick((tick) => tick + 1)}
            >
              <RefreshCwIcon
                aria-hidden
                className={cn("size-3.5", isLoading && "animate-spin motion-reduce:animate-none")}
              />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-slot="announcement-mark-all-read"
            className="shrink-0"
            disabled={unreadCount === 0}
            onClick={markAllRead}
          >
            全部已读
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="关闭公告"
            title="关闭公告"
            data-slot="announcement-close"
            className="shrink-0"
            onClick={() => handleOpenChange(false)}
          >
            <XIcon aria-hidden className="size-3.5" />
          </Button>
        </div>

        <div
          data-slot="announcement-body"
          className="max-h-[min(24rem,60vh)] overflow-y-auto overscroll-contain"
        >
          {!controlled && (feedStatus.degraded || feedStatus.cached) && listState !== "loading" && listState !== "error" ? (
            <div
              data-slot="announcement-feed-status"
              role="status"
              className="border-b border-border/60 bg-warning/10 px-3 py-2 text-xs leading-5 text-foreground"
            >
              {feedStatus.cached ? "当前显示的是缓存内容，不是刚刚从网络读取的发布说明。" : null}
              {feedStatus.cached && feedStatus.reason ? " " : null}
              {feedStatus.reason ?? (feedStatus.degraded ? "更新源暂时不可用。" : null)}
            </div>
          ) : null}
          {listState === "loading" ? (
            <AnnouncementLoading />
          ) : listState === "error" ? (
            <AnnouncementError
              message={errorMessage ?? "请稍后重试。"}
              onRetry={() => setReloadTick((tick) => tick + 1)}
            />
          ) : listState === "empty" ? (
            <AnnouncementEmpty />
          ) : (
            <ul
              data-slot="announcement-list"
              className="m-0 flex list-none flex-col divide-y divide-border/60 p-0"
            >
              {all.map((item, index) => {
                const meta = TYPE_META[item.type]
                const TypeIcon = meta.icon
                const unread = !resolvedReadIds.includes(item.id)
                const expandable = hasBody(item)
                const expanded = expandable && expandedId === item.id
                const bodyId = `announcement-body-${baseId}-${index}`
                const dateLabel = formatAnnouncementDate(item.publishedAt)
                // 预先校验 http(s) 外链，闭包与 JSX 内都使用这个收窄后的值。
                const linkUrl = safeAnnouncementUrl(item.url)
                return (
                  <li
                    key={item.id}
                    data-slot="announcement-item"
                    data-type={item.type}
                    data-unread={unread ? "true" : "false"}
                    data-pinned={item.pinned ? "true" : undefined}
                    data-version={item.version}
                    className="min-w-0"
                  >
                    <button
                      type="button"
                      data-slot="announcement-item-trigger"
                      aria-expanded={expandable ? expanded : undefined}
                      aria-controls={expandable ? bodyId : undefined}
                      onClick={() => activateItem(item)}
                      className="flex w-full cursor-pointer flex-col gap-1 px-3 py-2.5 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 motion-reduce:transition-none"
                    >
                      <span className="flex w-full min-w-0 items-center gap-1.5">
                        <span
                          data-slot="announcement-item-type"
                          className={cn(
                            "inline-flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium ring-1 ring-inset",
                            meta.chipClassName
                          )}
                        >
                          <TypeIcon aria-hidden className="size-3" strokeWidth={1.75} />
                          {RESEARCH_ANNOUNCEMENT_TYPE_LABELS[item.type]}
                        </span>
                        {item.channel ? (
                          <span
                            data-slot="announcement-item-channel"
                            data-channel={item.channel}
                            className={cn(
                              "inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-xs font-semibold ring-1 ring-inset",
                              CHANNEL_CHIP_CLASS[item.channel]
                            )}
                          >
                            {RESEARCH_ANNOUNCEMENT_CHANNEL_LABELS[item.channel]}
                          </span>
                        ) : null}
                        {item.pinned ? (
                          <span
                            data-slot="announcement-item-pinned"
                            className="inline-flex h-5 shrink-0 items-center gap-0.5 rounded-md bg-muted px-1.5 text-xs font-medium text-muted-foreground"
                          >
                            <PinIcon aria-hidden className="size-3" />
                            置顶
                          </span>
                        ) : null}
                        <span className="min-w-0 flex-1" />
                        {unread ? (
                          <span
                            data-slot="announcement-item-unread-dot"
                            aria-hidden
                            className="size-1.5 shrink-0 rounded-full bg-primary"
                          />
                        ) : null}
                        <span className="sr-only">{unread ? "未读" : "已读"}</span>
                        {dateLabel ? (
                          <time
                            data-slot="announcement-item-date"
                            dateTime={item.publishedAt}
                            className="shrink-0 text-xs text-muted-foreground tabular-nums"
                          >
                            {dateLabel}
                          </time>
                        ) : null}
                      </span>
                      <span
                        data-slot="announcement-item-title"
                        className={cn(
                          "block text-sm leading-5 break-words text-foreground",
                          unread ? "font-semibold" : "font-medium"
                        )}
                      >
                        {item.title}
                      </span>
                      {item.summary ? (
                        <span
                          data-slot="announcement-item-summary"
                          className="line-clamp-2 block text-xs leading-5 break-words text-muted-foreground"
                        >
                          {item.summary}
                        </span>
                      ) : null}
                      {item.type === "release" && item.updateAvailable && onStartUpdate ? (
                        <span className="flex items-center gap-1 text-xs font-medium text-primary">
                          更新到 {item.version ?? "新版本"}
                        </span>
                      ) : expandable || (linkUrl !== null && !expandable) ? (
                        <span className="flex items-center gap-1 text-xs font-medium text-primary">
                          {expandable ? (
                            <>
                              {expanded ? "收起" : "展开全文"}
                              <ChevronDownIcon
                                aria-hidden
                                className={cn(
                                  "size-3 transition-transform motion-reduce:transition-none",
                                  expanded && "rotate-180"
                                )}
                              />
                            </>
                          ) : (
                            <>
                              打开链接
                              <ExternalLinkIcon aria-hidden className="size-3" />
                            </>
                          )}
                        </span>
                      ) : null}
                    </button>
                    {expanded ? (
                      <div
                        id={bodyId}
                        data-slot="announcement-item-body"
                        className="border-t border-border/60 bg-muted/30 px-3 py-2.5"
                      >
                        <p className="text-xs leading-5 break-words whitespace-pre-line text-foreground/90">
                          {item.body}
                        </p>
                        {linkUrl ? (
                          <button
                            type="button"
                            data-slot="announcement-item-link"
                            onClick={() => {
                              markRead(item.id)
                              openExternalUrl(linkUrl, onOpenLink)
                            }}
                            className="mt-2 inline-flex h-6 cursor-pointer items-center gap-1 rounded-md bg-background px-2 text-xs font-medium text-primary ring-1 ring-border outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none"
                          >
                            查看详情
                            <ExternalLinkIcon aria-hidden className="size-3" />
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {listState === "ready" ? (
          <div
            data-slot="announcement-footer"
            className="border-t border-border/60 px-3 py-2 text-xs text-muted-foreground"
          >
            {readIds !== undefined
              ? "已读状态由宿主管理"
              : resolvedStorageKey === null
                ? "仅保留本次会话的已读状态"
                : "已读状态保存在本机"}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

export { ResearchAnnouncementCenter }
