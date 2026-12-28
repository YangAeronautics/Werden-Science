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

/** Werden Science 官方图形标（logo v2）：开口轨道环 + 羽毛「1」，渐变沿用语义图表色阶以适配明暗与皮肤。 */
function WerdenLogo({ className }: { className?: string }) {
  const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const wrId = `werden-wr-${uid}`
  const woId = `werden-wo-${uid}`
  return (
    <svg
      viewBox="0 0 360 360"
      aria-hidden="true"
      data-slot="werden-logo"
      className={cn("size-5 shrink-0", className)}
    >
      <defs>
        <linearGradient
          id={wrId}
          gradientUnits="userSpaceOnUse"
          x1="252.1"
          y1="-71.4"
          x2="7.6"
          y2="75.5"
        >
          <stop offset="0%" stopColor="var(--chart-1)" />
          <stop offset="29%" stopColor="var(--chart-2)" />
          <stop offset="46%" stopColor="var(--chart-3)" />
          <stop offset="61%" stopColor="var(--chart-4)" />
          <stop offset="100%" stopColor="var(--chart-5)" />
        </linearGradient>
        <linearGradient
          id={woId}
          gradientUnits="userSpaceOnUse"
          x1="23.62"
          y1="-72.7"
          x2="-74.05"
          y2="227.91"
        >
          <stop offset="0%" stopColor="var(--chart-1)" />
          <stop offset="43%" stopColor="var(--chart-2)" />
          <stop offset="57%" stopColor="var(--chart-3)" />
          <stop offset="68%" stopColor="var(--chart-4)" />
          <stop offset="73.9%" stopColor="var(--chart-4)" stopOpacity={0.879} />
          <stop offset="78.3%" stopColor="var(--chart-4)" stopOpacity={0.736} />
          <stop offset="82.6%" stopColor="var(--chart-4)" stopOpacity={0.571} />
          <stop offset="87%" stopColor="var(--chart-4)" stopOpacity={0.429} />
          <stop offset="91.3%" stopColor="var(--chart-4)" stopOpacity={0.308} />
          <stop offset="95.7%" stopColor="var(--chart-4)" stopOpacity={0.203} />
          <stop offset="100%" stopColor="var(--chart-4)" stopOpacity={0.126} />
        </linearGradient>
      </defs>
      <g transform="translate(27.470 0) scale(0.722892) translate(-20 -20) translate(19.953 20.17) scale(0.47293) translate(-370.8 -96.7) scale(3.09)">
        <path
          fill={`url(#${wrId})`}
          d="M184.85 109.47C166.19 124.75 155.45 147.86 151.23 169.77C147.02 191.67 148.49 212.58 152.47 231.35C156.45 250.12 163.06 267.24 172.51 282.66C181.96 298.09 194.5 311.74 209.88 321.91C225.26 332.08 243.4 338.65 262.45 340.51C281.5 342.36 301.4 339.57 320.03 332.03C338.66 324.5 356.04 312.18 369.65 295.78C383.26 279.38 392.96 258.84 396.63 236.69C400.3 214.53 397.92 190.88 389.52 169.1C381.12 147.33 366.81 126.84 347.01 113.77L348.53 111.68C368.22 125.64 384.68 144.51 395.14 166.48C405.61 188.45 410.16 213.21 408.46 237.51C406.76 261.81 398.78 285.65 385.52 306.08C372.25 326.51 353.72 343.49 332.21 354.93C310.7 366.37 286.26 372.23 261.9 371.81C237.54 371.38 213.32 364.67 192.23 352.49C171.13 340.31 153.2 322.69 140.65 301.81C128.11 280.93 120.97 256.83 120.12 232.48C119.27 208.13 124.71 183.59 135.77 161.89C146.83 140.18 163.48 121.36 183.68 107.74Z"
        />
        <path
          fill={`url(#${woId})`}
          fillRule="evenodd"
          d="M355.6 31.3C327.98 36.84 322.07 51.04 300.67 65.4C276.68 81.49 248.99 91.35 221 98L232 138.7C250.34 138.81 266.79 137.02 284.2 131C264.76 196.53 244.31 262.88 229 329.5L236.6 330.7C258.27 281.84 275.18 230.03 289.3 178.5C284.56 207.38 276.56 235.82 268.8 264C282.97 230.44 299.32 187.84 307.3 152.5C296.59 215.22 270.33 272.16 251.4 332.5L255 333.4C267.53 299.35 277.42 269.07 287.18 233.45C294.17 207.94 302.85 180.78 312.12 156.1C328.44 112.62 345.1 74.97 355.6 31.3ZM247.4 320L243 331.6L244.6 332ZM264.4 323L259.8 334.2L262.2 334.8ZM314.7 80.3C299.08 80.07 289.42 88.97 285.8 104C301.21 103.08 309.6 94.46 314.7 80.3Z"
        />
      </g>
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
