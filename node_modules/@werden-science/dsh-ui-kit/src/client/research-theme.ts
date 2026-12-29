import { AGENT_UI_CSS_VARS } from './theme-vars.generated.ts'
import type { ResearchSkin } from './registry/blocks/agent-ui/research-workbench/research-types.ts'

/**
 * 科研工作台外观只有两个维度：皮肤（9 套 Agent-UI 主题）× 明暗（浅色 / 深色 / 跟随宿主）。
 * 两者的色值都来自 `ui:sync -- --themes` 生成的 `agent-ui-themes.css` 与 `theme-vars.generated.ts`，
 * 本文件不再维护任何手写色板。
 */
export const RESEARCH_SKIN_IDS: readonly ResearchSkin[] = [
  'studio', 'caffeine', 'mono', 'aurora', 'carbon', 'ember', 'forest', 'ocean', 'sakura',
]

export const RESEARCH_SKIN_META: ReadonlyArray<{ id: ResearchSkin; title: string; name: string; hint: string }> = [
  { id: 'studio', title: 'Studio', name: '理性蓝', hint: '近黑主按钮 · 冷静中性灰' },
  { id: 'caffeine', title: 'Caffeine', name: '暖纸咖啡', hint: '咖啡棕主色 · 燕麦暖纸' },
  { id: 'mono', title: 'Mono', name: '纯灰', hint: '纯黑白灰 · 无彩色干扰' },
  { id: 'aurora', title: 'Aurora', name: '极光紫', hint: '极光紫主色 · 淡紫灰' },
  { id: 'carbon', title: 'Carbon', name: '石墨暖炭', hint: '石墨主色与金色点缀' },
  { id: 'ember', title: 'Ember', name: '余烬暖橙', hint: '暖橙主色 · 微暖灰' },
  { id: 'forest', title: 'Forest', name: '松林绿', hint: '松林绿主色 · 淡青灰' },
  { id: 'ocean', title: 'Ocean', name: '深海青蓝', hint: '深海蓝主色 · 浅青灰' },
  { id: 'sakura', title: 'Sakura', name: '樱粉', hint: '柔和樱粉主色 · 淡粉灰' },
]

export function isResearchSkin(value: unknown): value is ResearchSkin {
  return typeof value === 'string' && (RESEARCH_SKIN_IDS as readonly string[]).includes(value)
}

export function normalizeResearchSkin(value: unknown, fallback: ResearchSkin = 'studio'): ResearchSkin {
  return isResearchSkin(value) ? value : fallback
}

/** 明暗偏好落到实际调色：`system` 跟随宿主，其余照用户选择。 */
export function resolveColorMode(
  colorMode: 'system' | 'light' | 'dark',
  hostColorMode: 'light' | 'dark' = 'light',
): 'light' | 'dark' {
  return colorMode === 'system' ? hostColorMode : colorMode
}

/** 某皮肤某明暗下的 Agent-UI 语义令牌（生成表，缺皮肤时回退 studio）。 */
export function skinPalette(skin: ResearchSkin, mode: 'light' | 'dark'): Readonly<Record<string, string>> {
  const resolvedSkin: ResearchSkin = isResearchSkin(skin) ? skin : 'studio'
  return AGENT_UI_CSS_VARS[resolvedSkin][mode]
}

export interface HostFrameTokenPairLike {
  readonly light: string
  readonly dark: string
}

/**
 * 宿主外层窗口框需要临时对齐的令牌（H53 `ctx.theme.overrideTokens`）。
 * 取当前皮肤在当前明暗下的 `--sidebar` 一族，使桌面窗口顶栏与 Web 分栏接缝融入工作台左栏。
 */
export function computeHostFrameTokens(
  skin: ResearchSkin = 'studio',
  mode: 'light' | 'dark' = 'light',
): Record<string, HostFrameTokenPairLike> {
  const palette = skinPalette(skin, mode)
  const sidebar = palette['sidebar'] ?? 'oklch(0.954 0.002 260)'
  const labelPrimary = palette['sidebar-foreground'] ?? 'oklch(0.22 0.003 260)'
  const labelSecondary = palette['muted-foreground'] ?? labelPrimary
  const hoverBg = palette['sidebar-accent'] ?? sidebar
  const pair = (value: string): HostFrameTokenPairLike => ({ light: value, dark: value })
  return {
    '--dsw-specific-sidebar-fill': pair(sidebar),
    '--dsw-alias-bg-base': pair(sidebar),
    '--dsw-alias-border-l3': pair('transparent'),
    '--dsw-alias-label-primary': pair(labelPrimary),
    '--dsw-alias-label-secondary': pair(labelSecondary),
    '--dsw-alias-interactive-bg-hover': pair(hoverBg),
  }
}
