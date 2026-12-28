"use client"

import * as React from "react"
import {
  ChevronRightIcon,
  CornerUpLeftIcon,
  MenuIcon,
  MinusIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  SquareIcon,
  XIcon,
} from "lucide-react"

import { cn } from "../../../lib/utils.ts"

import { ResearchAnnouncementCenter } from "../announcement-center/announcement-center.tsx"
import type { ResearchTopbarProps } from "./research-types.ts"

/** WERDEN IDENTITY 03 — A · Flow (渐宽连弧)，使用语义图表色阶自动适配明暗与皮肤。 */
function WerdenLogo({ className }: { className?: string }) {
  const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const orbitId = `werden-orbit-${uid}`
  const riseId = `werden-rise-${uid}`
  return (
    <svg
      viewBox="0 0 360 360"
      aria-hidden="true"
      data-slot="werden-logo"
      className={cn("size-5 shrink-0", className)}
    >
      <defs>
        <radialGradient
          id={orbitId}
          gradientUnits="userSpaceOnUse"
          cx="0"
          cy="0"
          r="242"
          gradientTransform="translate(270 83) scale(1 2.2)"
        >
          <stop offset="3%" stopColor="var(--chart-1)" />
          <stop offset="45%" stopColor="var(--chart-2)" />
          <stop offset="72%" stopColor="var(--chart-3)" />
          <stop offset="94%" stopColor="var(--chart-4)" />
        </radialGradient>
        <linearGradient id={riseId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--chart-2)" stopOpacity={1} />
          <stop offset="45%" stopColor="var(--chart-3)" stopOpacity={1} />
          <stop offset="72%" stopColor="var(--chart-4)" stopOpacity={0.73} />
          <stop offset="88%" stopColor="var(--chart-4)" stopOpacity={0.31} />
          <stop offset="100%" stopColor="var(--chart-5)" stopOpacity={0.04} />
        </linearGradient>
      </defs>
      <path
        fill={`url(#${orbitId})`}
        d="M274 79C311 107 335 151 335 199C335 283 266 350 180 350C94 350 25 283 25 199C25 154 45 113 76 86L103 124C83 144 72 170 72 199C72 265 123 317 186 317C258 317 316 264 316 199C316 155 296 115 266 89Z"
      />
      <path
        fill={`url(#${riseId})`}
        d="M114 71C137 59 158 39 178 13H213V297L164 271V80Q143 102 116 111Z"
      />
    </svg>
  )
}

/**
 * Antigravity 式贯通全宽窗口顶栏（`h-10`，与左栏同底色 `--sidebar`，零分割线衔接）：
 * - 左段：工作台 LOGO + 左侧栏折叠/展开键（+ 子会话回溯面包屑）
 * - 中段：居中「对话 | 画布」等分段视图切换药丸
 * - 右段：页面轻量动作 + 右侧详情栏折叠/展开键 + 桌面端最小化/最大化/关闭三键
 */
function ResearchTopbar({
  sidebarCollapsed,
  showSidebarToggle = true,
  detailOpen,
  showDetailToggle,
  showWindowControls = true,
  onMinimizeWindow,
  onMaximizeWindow,
  onCloseWindow,
  lineage,
  onReturnToParent,
  pageTitle,
  topicTitle,
  viewOptions,
  activeViewId,
  onViewChange,
  viewPillLabel,
  agentSelector,
  headerActions,
  announcements,
  onToggleSidebar,
  onDetailOpenChange,
  onExit,
  onOpenNavigation,
  className,
}: ResearchTopbarProps) {
  const SidebarIcon = sidebarCollapsed ? PanelLeftOpenIcon : PanelLeftCloseIcon
  const sidebarLabel = sidebarCollapsed ? "展开左栏" : "收起左栏"
  const DetailIcon = detailOpen ? PanelRightCloseIcon : PanelRightOpenIcon
  const detailLabel = detailOpen ? "收起右侧详情栏" : "展开右侧详情栏"
  const resolvedActiveId =
    viewOptions && viewOptions.length > 0
      ? (activeViewId ?? viewOptions[0]?.id ?? "")
      : ""

  const iconButtonClass =
    "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/75 outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring/50 motion-reduce:transition-none"

  return (
    <header
      data-slot="research-topbar"
      className={cn(
        "@container/topbar grid h-10 w-full min-w-0 shrink-0 grid-cols-[minmax(0,1fr)_minmax(0,max-content)_minmax(0,1fr)] items-center gap-2 bg-sidebar px-2.5 text-sidebar-foreground select-none",
        className
      )}
    >
      {/* 左段：LOGO + 左侧栏折叠/展开键（展开态对齐 240px 侧栏右缘）+ 可选子会话面包屑 */}
      <div className="flex min-w-0 items-center gap-1">
        <div
          className="flex min-w-0 shrink-0 items-center gap-1"
        >
          {onOpenNavigation ? (
            <button
              type="button"
              aria-label="打开导航"
              title="打开导航"
              data-slot="research-topbar-navigation"
              onClick={onOpenNavigation}
              className={iconButtonClass}
            >
              <MenuIcon aria-hidden strokeWidth={1.5} className="size-3.5" />
            </button>
          ) : showSidebarToggle && onToggleSidebar ? (
            <button
              type="button"
              aria-label={sidebarLabel}
              title={sidebarLabel}
              aria-pressed={!sidebarCollapsed}
              data-slot="research-topbar-sidebar-toggle"
              onClick={onToggleSidebar}
              className={iconButtonClass}
            >
              <SidebarIcon aria-hidden strokeWidth={1.5} className="size-3.5" />
            </button>
          ) : null}
        </div>

        {agentSelector ? (
          <div className="flex min-w-0 items-center border-l border-sidebar-border/70 pl-1">
            {agentSelector}
          </div>
        ) : null}

        {lineage ? (
          <nav
            aria-label="会话层级"
            data-slot="research-session-lineage"
            className="ml-1 flex min-w-0 items-center gap-1 text-xs"
          >
            <button
              type="button"
              data-slot="research-lineage-back"
              onClick={() => onReturnToParent?.(lineage.parentSessionId)}
              className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md bg-sidebar-accent px-2 text-xs font-medium text-sidebar-accent-foreground ring-1 ring-sidebar-border outline-none transition-colors hover:brightness-110 focus-visible:ring-2 focus-visible:ring-sidebar-ring/50"
            >
              <CornerUpLeftIcon aria-hidden strokeWidth={1.5} className="size-3 text-primary" />
              <span>回总控</span>
            </button>
            <span className="hidden truncate text-sidebar-foreground/65 @xl/topbar:inline">
              {lineage.parentLabel}
            </span>
            <ChevronRightIcon
              aria-hidden
              strokeWidth={1.5}
              className="hidden size-3 shrink-0 text-sidebar-foreground/65 @xl/topbar:inline"
            />
            <span className="truncate font-medium text-sidebar-foreground">
              {lineage.currentLabel}
            </span>
          </nav>
        ) : null}
      </div>

      {/* 中段：「对话 | 画布」药丸（或其他页面视图切换药丸） */}
      <div className="flex min-w-0 justify-center">
        {viewOptions && viewOptions.length > 0 ? (
          <div
            role="radiogroup"
            aria-label={viewPillLabel ?? "切换视图模式"}
            data-slot="research-view-pill"
            className="inline-flex h-7 min-w-0 items-center overflow-x-auto rounded-md bg-sidebar-accent p-0.5 ring-1 ring-sidebar-border/70"
          >
            {viewOptions.map((option) => {
              const selected = resolvedActiveId === option.id
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  disabled={option.disabled}
                  aria-checked={selected}
                  onClick={() => onViewChange?.(option.id)}
                  className={cn(
                    "inline-flex h-6 items-center rounded-sm px-3 text-xs font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sidebar-ring/50 motion-reduce:transition-none",
                    option.disabled
                      ? "cursor-not-allowed text-sidebar-foreground/40"
                      : selected
                        ? "cursor-pointer bg-card text-card-foreground shadow-2xs"
                        : "cursor-pointer text-sidebar-foreground/75 hover:text-sidebar-foreground"
                  )}
                >
                  {option.label}
                </button>
              )
            })}
          </div>
        ) : (pageTitle ?? topicTitle) ? (
          <span
            data-slot="research-topbar-page-title"
            className="truncate text-xs font-medium text-sidebar-foreground"
          >
            {pageTitle ?? topicTitle}
          </span>
        ) : null}
      </div>

      {/* 右段：轻量页面操作 + 公告铃铛 + 右侧详情栏折叠/展开键 + 最小化/最大化/关闭三键 */}
      <div className="flex min-w-0 items-center justify-end gap-1">
        {headerActions ? (
          <div className="flex min-w-0 items-center gap-1.5">{headerActions}</div>
        ) : null}

        {announcements === false ? null : (
          <ResearchAnnouncementCenter {...(announcements ?? {})} />
        )}

        {showDetailToggle ? (
          <button
            type="button"
            aria-label={detailLabel}
            title={detailLabel}
            aria-pressed={detailOpen}
            data-slot="research-topbar-detail"
            onClick={() => onDetailOpenChange(!detailOpen)}
            className={cn(
              iconButtonClass,
              detailOpen && "bg-sidebar-accent text-sidebar-accent-foreground"
            )}
          >
            <DetailIcon aria-hidden strokeWidth={1.5} className="size-3.5" />
          </button>
        ) : null}

        {showWindowControls ? (
          <div
            data-slot="research-topbar-window-controls"
            className="ml-1 flex shrink-0 items-center gap-0.5 border-l border-sidebar-border/80 pl-1.5"
          >
            <button
              type="button"
              aria-label="最小化"
              title="最小化"
              data-slot="research-window-minimize"
              onClick={onMinimizeWindow}
              className={iconButtonClass}
            >
              <MinusIcon aria-hidden strokeWidth={1.5} className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label="最大化"
              title="最大化"
              data-slot="research-window-maximize"
              onClick={onMaximizeWindow}
              className={iconButtonClass}
            >
              <SquareIcon aria-hidden strokeWidth={1.5} className="size-2.5" />
            </button>
            <button
              type="button"
              aria-label="关闭窗口"
              title="关闭窗口"
              data-slot="research-window-close"
              onClick={onCloseWindow ?? onExit}
              className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/75 outline-none transition-colors hover:bg-destructive hover:text-destructive-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring/50 motion-reduce:transition-none"
            >
              <XIcon aria-hidden strokeWidth={1.5} className="size-3.5" />
            </button>
          </div>
        ) : null}
      </div>
    </header>
  )
}

export { ResearchTopbar, WerdenLogo }
