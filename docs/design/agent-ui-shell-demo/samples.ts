import type { Project } from "./projects.ts"
import type { SessionListItem } from "../../../packages/client/ui-kit/src/client/registry/blocks/session/session-list.tsx"
import { DEFAULT_TOPICS } from "../../../packages/client/ui-kit/src/client/registry/blocks/agent-ui/topic-list/topic-list-data.ts"

export const PRESETS = [
  { label: "小准 · 课题总控（Auto）", brand: "deepseek" },
  { label: "文献综述", brand: "claude" },
  { label: "数据分析", brand: "codex" },
  { label: "实验设计", brand: "antigravity" },
] as const

const DEMO_SESSIONS: (SessionListItem & { topicId: string })[] = [
  {
    id: "s-1", topicId: "t-heat",
    title: "夜跑热暴露：逐分钟传感器清洗",
    status: "running",
    project: "heat-exposure",
    model: "deepseek-chat",
    client: "DeepSeek Harness",
    updatedAt: "22:40",
    dayKey: "2026-12-11",
    dayLabel: "12 月 11 日",
    tokens: 18400,
    cost: 0.42,
    currency: "USD",
    contextPercent: 38,
  },
  {
    id: "s-2", topicId: "t-diary",
    title: "睡眠日记量表的编码复核",
    status: "waiting",
    project: "sleep-diary",
    model: "claude-4.5-sonnet",
    client: "Claude Code",
    updatedAt: "21:53",
    dayKey: "2026-12-11",
    dayLabel: "12 月 11 日",
    tokens: 9200,
    cost: 0.18,
    currency: "USD",
    contextPercent: 61,
  },
  {
    id: "s-3", topicId: "t-shade",
    title: "街段遮阴率对齐气象站时段",
    status: "idle",
    project: "heat-exposure",
    model: "gpt-5-codex",
    client: "Codex",
    updatedAt: "20:16",
    dayKey: "2026-12-11",
    dayLabel: "12 月 11 日",
    tokens: 5100,
    cost: null,
    currency: "USD",
    contextPercent: 22,
  },
  {
    id: "s-4", topicId: "t-tide",
    title: "潮位缺测窗口的插补脚本",
    status: "verifying",
    project: "tide-gap",
    model: "qwen3-max",
    client: "OpenCode",
    updatedAt: "23:05",
    dayKey: "2026-12-10",
    dayLabel: "12 月 10 日",
    tokens: 23100,
    cost: 0.61,
    currency: "USD",
    contextPercent: 74,
  },
  {
    id: "s-5", topicId: "t-diary",
    title: "回忆偏差的预注册草稿",
    status: "idle",
    project: "sleep-diary",
    model: "claude-4.5-sonnet",
    client: "Claude Code",
    updatedAt: "15:02",
    dayKey: "2026-12-10",
    dayLabel: "12 月 10 日",
    tokens: null,
    cost: null,
    contextPercent: null,
  },
]

export const sampleProjects: Project[] = DEFAULT_TOPICS.map(topic => {
  const sessions = DEMO_SESSIONS.filter(row => row.topicId === topic.id)
  return { ...topic, folders: [], sessions, sessionCount: sessions.length, references: [] }
})
