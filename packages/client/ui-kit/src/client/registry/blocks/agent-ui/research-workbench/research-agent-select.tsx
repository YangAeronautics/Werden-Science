"use client"

import * as React from "react"
import { CheckIcon, ChevronDownIcon, PlusIcon } from "lucide-react"

import { cn } from "../../../lib/utils.ts"
import { Popover, PopoverContent, PopoverTrigger } from "../../../ui/popover.tsx"
import { usePortalContainer } from "../../../ui/portal-container.tsx"

import { ResearchAgentGlyph } from "./research-agent-row.tsx"
import type { ResearchAgent, ResearchAgentTone } from "./research-types.ts"

export interface ResearchAgentPresetSelectProps {
  agents: readonly ResearchAgent[]
  activeAgentId: string
  runningAgentIds?: readonly string[]
  pendingAgentIds?: readonly string[]
  onActiveAgentChange: (agent: ResearchAgent) => void
  onAddAgent?: () => void
}

function toneFor(agent: ResearchAgent, index: number): ResearchAgentTone {
  if (agent.tone !== undefined) return agent.tone
  return (((index % 5) + 1) as ResearchAgentTone)
}

/** 顶栏内嵌的当前智能体下拉选择器：取代原舞台顶部整行 Preset 胶囊横条。 */
function ResearchAgentPresetSelect({
  agents,
  activeAgentId,
  runningAgentIds = [],
  pendingAgentIds = [],
  onActiveAgentChange,
  onAddAgent,
}: ResearchAgentPresetSelectProps) {
  const [open, setOpen] = React.useState(false)
  const portalContainer = usePortalContainer()
  const running = new Set(runningAgentIds)
  const pending = new Set(pendingAgentIds)
  const currentIndex = Math.max(0, agents.findIndex(item => item.id === activeAgentId))
  const current = agents[currentIndex]

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="research-agent-select-trigger"
          aria-label={current ? `当前智能体：${current.name}，点击切换` : "选择智能体"}
          title={current ? `${current.name} · 点击切换智能体` : "选择智能体"}
          className="inline-flex h-7 min-w-0 max-w-40 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring/50"
        >
          {current ? (
            <>
              <ResearchAgentGlyph agent={current} tone={toneFor(current, currentIndex)} selected size={26} />
              <span className="max-w-24 truncate">{current.name}</span>
            </>
          ) : (
            <span>选择智能体</span>
          )}
          {pending.size > 0 ? (
            <span role="img" aria-label="有待确认事项" data-slot="research-agent-pending-indicator" className="size-1.5 shrink-0 rounded-full bg-warning" />
          ) : null}
          <ChevronDownIcon aria-hidden strokeWidth={1.5} className="size-3 shrink-0 opacity-70" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        container={portalContainer}
        align="start"
        sideOffset={6}
        className="w-72 rounded-lg border-border/80 bg-popover p-1.5 text-popover-foreground"
      >
        <div role="radiogroup" aria-label="选择智能体" data-slot="research-agent-select-list" className="flex max-h-80 flex-col gap-0.5 overflow-y-auto">
          {agents.map((item, index) => {
            const selected = item.id === activeAgentId
            const isRunning = running.has(item.id)
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={selected}
                title={item.description || item.role}
                data-slot="research-agent-preset"
                data-kind={item.kind}
                onClick={() => {
                  onActiveAgentChange(item)
                  setOpen(false)
                }}
                className={cn(
                  "flex h-14 w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
                  selected ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
                )}
              >
                <ResearchAgentGlyph agent={item} tone={toneFor(item, index)} selected={selected} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <span className="truncate">{item.name}</span>
                    {isRunning ? (
                      <span role="img" aria-label="有会话在运行" data-slot="research-agent-running-badge" className="size-1.5 shrink-0 rounded-full bg-success motion-safe:animate-pulse" />
                    ) : null}
                  </span>
                  <span className="mt-0.5 block h-4 truncate text-2xs leading-4 text-muted-foreground">{(item.description ?? '').trim() || (/[\u4e00-\u9fa5]/.test(item.role ?? '') ? item.role : '')}</span>
                </span>
                {pending.has(item.id) ? (
                  <span role="img" aria-label="等待你确认" className="size-2 shrink-0 rounded-full bg-warning ring-1 ring-warning/40" />
                ) : null}
                {selected ? <CheckIcon aria-hidden className="size-3.5 shrink-0 text-primary" /> : null}
              </button>
            )
          })}
        </div>
        {onAddAgent ? (
          <div className="mt-1 border-t border-border/70 pt-1">
            <button
              type="button"
              data-slot="research-agent-add"
              onClick={() => {
                setOpen(false)
                onAddAgent()
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground outline-none hover:bg-accent hover:text-foreground"
            >
              <PlusIcon aria-hidden className="size-3.5" />
              管理智能体团队…
            </button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

export { ResearchAgentPresetSelect }
