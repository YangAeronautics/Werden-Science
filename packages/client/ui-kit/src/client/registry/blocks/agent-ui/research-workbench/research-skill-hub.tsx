"use client"

import * as React from "react"
import {
  ArrowUpRightIcon,
  BlocksIcon,
  BookOpenIcon,
  DatabaseIcon,
  FileSearchIcon,
  FlaskConicalIcon,
  PenLineIcon,
  SearchIcon,
  ShieldCheckIcon,
  TerminalIcon,
} from "lucide-react"

import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "../../../ui/empty.tsx"

import type {
  Readiness,
  ResearchSkillEntry,
  ResearchSkillHubProps,
} from "./research-types.ts"

const CATEGORIES = ["全部", "文献检索", "证据审计", "实验与代码", "写作与排版"] as const

function SkillGlyph({ item }: { item: ResearchSkillEntry }) {
  const nameKey = `${item.id} ${item.name}`.toLowerCase()
  const catKey = item.category.toLowerCase()
  const cls = "size-4 shrink-0"
  if (nameKey.includes("pdf") || nameKey.includes("解析") || nameKey.includes("mineru") || nameKey.includes("版面")) {
    return <FileSearchIcon aria-hidden strokeWidth={1.5} className={cls} />
  }
  if (nameKey.includes("多模态") || nameKey.includes("素材") || nameKey.includes("rag") || nameKey.includes("本地") || nameKey.includes("digup")) {
    return <DatabaseIcon aria-hidden strokeWidth={1.5} className={cls} />
  }
  if (nameKey.includes("audit") || nameKey.includes("审计") || nameKey.includes("出处") || catKey.includes("审计")) {
    return <ShieldCheckIcon aria-hidden strokeWidth={1.5} className={cls} />
  }
  if (nameKey.includes("experiment") || nameKey.includes("实验") || nameKey.includes("矩阵") || nameKey.includes("python")) {
    return <FlaskConicalIcon aria-hidden strokeWidth={1.5} className={cls} />
  }
  if (nameKey.includes("latex") || nameKey.includes("写作") || nameKey.includes("排版") || catKey.includes("写作")) {
    return <PenLineIcon aria-hidden strokeWidth={1.5} className={cls} />
  }
  if (nameKey.includes("code") || nameKey.includes("mcp") || nameKey.includes("cli") || nameKey.includes("代码")) {
    return <TerminalIcon aria-hidden strokeWidth={1.5} className={cls} />
  }
  if (nameKey.includes("arxiv") || nameKey.includes("scholar") || nameKey.includes("文献") || catKey.includes("文献")) {
    return <BookOpenIcon aria-hidden strokeWidth={1.5} className={cls} />
  }
  return <BlocksIcon aria-hidden strokeWidth={1.5} className={cls} />
}

function kindBadge(kind: ResearchSkillEntry["kind"]): string {
  switch (kind) {
    case "skill":
      return "技能"
    case "mcp":
      return "MCP"
    case "connector":
      return "连接器"
    default: {
      const unreachable: never = kind
      return unreachable
    }
  }
}

function statusMeta(status: Readiness): { label: string; dot: string } {
  switch (status) {
    case "ready":
      return { label: "随包内置", dot: "bg-success" }
    case "missing":
      return { label: "待配置", dot: "bg-warning" }
    case "failed":
      return { label: "异常", dot: "bg-destructive" }
    default: {
      const unreachable: never = status
      return unreachable
    }
  }
}

/** 科研能力库：Skill、MCP 与科研连接器目录，支持按领域筛选与启停装配。 */
function ResearchSkillHub({
  skills,
  catalogImport,
  view: controlledView,
  onViewChange,
  hideHeader = false,
  onOpenSkill,
  onOpenCapabilities,
  className,
}: ResearchSkillHubProps) {
  const [internalView, setInternalView] = React.useState<"catalog" | "import">("catalog")
  const view = controlledView ?? internalView
  const setView = (next: "catalog" | "import") => {
    if (controlledView === undefined) setInternalView(next)
    onViewChange?.(next)
  }
  const [category, setCategory] = React.useState<(typeof CATEGORIES)[number]>("全部")
  const [query, setQuery] = React.useState("")

  const needle = query.trim().toLowerCase()
  const visible = skills.filter((item) => {
    const matchCategory = category === "全部" || item.category === category
    const matchQuery =
      needle === "" ||
      item.name.toLowerCase().includes(needle) ||
      item.summary.toLowerCase().includes(needle)
    return matchCategory && matchQuery
  })

  const categoryCount = (cat: (typeof CATEGORIES)[number]) =>
    cat === "全部" ? skills.length : skills.filter((item) => item.category === cat).length

  return (
    <div
      data-slot="research-skill-hub"
      data-view={view}
      className={cn(
        "@container/skills flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground",
        className
      )}
    >
      {!hideHeader ? (
        <div className="grid h-11 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-border/60 px-3">
          <h2 className="truncate text-sm font-medium tracking-tight text-foreground">
            科研能力库
          </h2>
          <div className="flex justify-center">
            {catalogImport ? (
              <div
                role="tablist"
                aria-label="能力库视图"
                className="inline-flex h-8 items-center rounded-full border border-border/60 bg-muted/85 p-0.5 text-xs"
              >
                {(
                  [
                    { id: "catalog", label: "能力目录" },
                    { id: "import", label: "能力市场" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={view === opt.id}
                    onClick={() => setView(opt.id)}
                    className={cn(
                      "inline-flex h-7 cursor-pointer items-center rounded-full px-3.5 font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
                      view === opt.id
                        ? "bg-card text-card-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="flex justify-end">
            {onOpenCapabilities ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={onOpenCapabilities}
              >
                前往智能体装配
                <ArrowUpRightIcon aria-hidden />
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {view === "catalog" ? (
        <>
          {/* 对齐 Accordee AppLibrary 工具条：左为自动换行带计数分类 Tabs（避免窄屏裁切），右为紧凑搜索框 */}
          <div className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border/60 px-3 py-1.5">
            <div
              role="tablist"
              aria-label="能力分类"
              className="inline-flex min-w-0 flex-wrap items-center gap-0.5 rounded-lg bg-foreground/[0.06] p-0.5 ring-1 ring-border/50"
            >
              {CATEGORIES.map((item) => {
                const selected = category === item
                return (
                  <button
                    key={item}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setCategory(item)}
                    className={cn(
                      "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-3 text-xs whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none",
                      selected
                        ? "bg-card font-medium text-card-foreground shadow-2xs ring-1 ring-border/30"
                        : "text-muted-foreground hover:bg-card/50 hover:text-foreground"
                    )}
                  >
                    <span>{item}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {categoryCount(item)}
                    </span>
                  </button>
                )
              })}
            </div>

            <label className="flex h-8 w-44 shrink-0 items-center gap-2 rounded-md border border-border/80 bg-card px-2.5 text-xs transition-colors focus-within:ring-2 focus-within:ring-ring/40 @lg/skills:w-64">
              <SearchIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="sr-only">搜索科研能力</span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索技能名称或功能描述…"
                className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
              />
            </label>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            {visible.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>没有匹配的科研能力</EmptyTitle>
                  <EmptyDescription>换个关键词，或者切回「全部」分类查看。</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
                {visible.map((item) => {
                  const meta = statusMeta(item.status)
                  return (
                    <li
                      key={item.id}
                      data-slot="research-skill-card"
                      role={onOpenSkill ? "button" : undefined}
                      tabIndex={onOpenSkill ? 0 : undefined}
                      onClick={() => onOpenSkill?.(item.id)}
                      onKeyDown={(event) => {
                        if (!onOpenSkill) return
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault()
                          onOpenSkill(item.id)
                        }
                      }}
                      className={cn(
                        "flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 text-card-foreground shadow-2xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                        item.status === "failed"
                          ? "border-destructive/30"
                          : item.status === "missing"
                            ? "border-warning/35"
                            : "border-border/80",
                        onOpenSkill ? "cursor-pointer transition-colors hover:border-border hover:bg-accent/35" : undefined,
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            aria-hidden
                            className={cn(
                              "flex size-9 shrink-0 items-center justify-center rounded-lg border",
                              item.status === "failed"
                                ? "border-destructive/30 bg-destructive/10 text-destructive"
                                : item.status === "missing"
                                  ? "border-warning/30 bg-warning/10 text-warning"
                                  : "border-border/70 bg-muted/45 text-foreground/80"
                            )}
                          >
                            <SkillGlyph item={item} />
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{item.name}</p>
                            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                              {item.kind !== "skill" ? (
                                <span className="rounded-sm bg-muted px-1.5 py-0.5 text-2xs font-medium text-foreground/80">
                                  {kindBadge(item.kind)}
                                </span>
                              ) : null}
                              <span className="truncate">{item.category}</span>
                            </div>
                          </div>
                        </div>

                      </div>
                      <p className="line-clamp-3 text-xs/relaxed text-muted-foreground" title={item.summary}>
                        {item.summary}
                      </p>
                      <div className="mt-auto flex items-center justify-between border-t border-border/50 pt-2.5 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <span className={cn("size-1.5 rounded-full", meta.dot)} />
                          {meta.label}
                        </span>
                        {item.status === "failed" ? (
                          <span className="font-medium text-destructive">{onOpenSkill ? "排查异常 →" : "环境异常"}</span>
                        ) : item.status === "missing" ? (
                          <span className="font-medium text-warning">{onOpenSkill ? "去配置 →" : "缺少依赖"}</span>
                        ) : onOpenCapabilities ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={(event) => { event.stopPropagation(); onOpenCapabilities() }}
                            title="前往「智能体 → 团队配置」将此技能分配给具体分身"
                          >
                            分配给智能体
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="w-full">
            {catalogImport ?? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>未挂载科研能力市场面板</EmptyTitle>
                  <EmptyDescription>可在数据仓配置能力市场仓库以浏览、导入数据库、技能与智能体包。</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </div>
        </div>
      )}
    </div>
  )
}


export interface UnifiedSkillMarketProps {
  catalogImport?: React.ReactNode
  views?: ReadonlyArray<{ id: string; label: string; content: React.ReactNode }>
  className?: string
}

/**
 * 统一「能力市场」容器：顶层只保留一个能力市场入口，
 * 将社区市场（capability.module 贡献点）、科研包/数据集仓库及其他扩展模块收进内部分区页签。
 */
function UnifiedSkillMarket({ catalogImport, views = [], className }: UnifiedSkillMarketProps) {
  const isCommunityView = (item: { id: string }) =>
    item.id === "community-market" || item.id === "contribution:community-market"
  const community = views.find(isCommunityView)
  const others = views.filter(item => !isCommunityView(item))
  const tabs: Array<{ id: string; label: string; content: React.ReactNode }> = [
    ...(community ? [{ id: "community", label: "社区与插件", content: community.content }] : []),
    ...(catalogImport != null ? [{ id: "packs", label: "科研包与数据集", content: catalogImport }] : []),
    ...others.map(item => ({ id: item.id, label: item.label, content: item.content })),
  ]
  const [activeId, setActiveId] = React.useState<string>(tabs[0]?.id ?? "")
  const active = tabs.find(item => item.id === activeId) ?? tabs[0]

  if (!active) {
    return (
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>暂无可用市场分区</EmptyTitle>
          <EmptyDescription>能力市场面板尚未挂载。</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <section
      data-slot="unified-skill-market"
      aria-label="能力市场"
      className={cn("flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground", className)}
    >
      {tabs.length > 1 ? (
        <div className="flex h-10 shrink-0 items-center border-b border-border/50 px-4">
          <div role="tablist" aria-label="能力市场分区" className="inline-flex h-8 items-center gap-0.5 rounded-lg bg-foreground/[0.06] p-0.5 ring-1 ring-border/50">
            {tabs.map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active.id === tab.id}
                onClick={() => setActiveId(tab.id)}
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center rounded-md px-3 text-xs whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
                  active.id === tab.id ? "bg-card font-medium text-card-foreground shadow-2xs ring-1 ring-border/30" : "text-muted-foreground hover:bg-card/50 hover:text-foreground",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div key={active.id} className="min-h-0 min-w-0 flex-1 overflow-hidden">
        {active.content}
      </div>
    </section>
  )
}

export { ResearchSkillHub, UnifiedSkillMarket }
