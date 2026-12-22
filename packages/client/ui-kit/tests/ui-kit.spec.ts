import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context, FiberState } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { cn as registryClasses } from '../src/client/registry/lib/utils.ts'
import * as hostAnchor from '../src/index.ts'
import * as clientKit from '../src/client/index.ts'

describe('@werden-science/dsh-ui-kit', () => {
  it('mounts host anchor cleanly and generates [data-werden-ui] scoped OKLCH CSS without global :root leakage', async () => {
    const hostCtx = new Context()
    const hostFiber = hostCtx.plugin(hostAnchor)
    await hostFiber.await()
    expect(hostFiber.state).toBe(FiberState.ACTIVE)
    await hostFiber.dispose()
    await hostCtx.fiber.dispose()

    expect(registryClasses('px-2', false, 'px-4')).toBe('px-4')
    expect(clientKit.cn('px-2', false, undefined, 'py-1')).toBe('px-2 py-1')

    const clientCtx = new Context()
    const clientFiber = clientCtx.plugin(clientKit)
    await clientFiber.await()
    expect(clientCtx.werdenTheme.state()).toEqual({
      skin: 'studio',
      mode: 'dark',
      density: 'default',
    })

    const monoCss = clientCtx.werdenTheme.configure({
      skin: 'mono',
      mode: 'light',
      density: 'compact',
    })
    expect(monoCss.startsWith('[data-werden-ui] {')).toBe(true)
    expect(monoCss).toContain('--topbar: oklch(0.930 0 0);')
    expect(monoCss).toContain('--sidebar: oklch(0.930 0 0);')
    expect(monoCss).toContain('--background: oklch(0.975 0 0);')
    expect(monoCss).toContain('--spacing: 0.225rem;')
    expect(monoCss).not.toContain(':root')

    const caffeineCss = clientCtx.werdenTheme.configure({
      skin: 'caffeine',
      mode: 'dark',
      density: 'comfortable',
    })
    expect(caffeineCss).toContain('--spacing: 0.275rem;')

    await clientFiber.dispose()
    expect(clientCtx.get('werdenTheme')).toBeUndefined()
    await clientCtx.fiber.dispose()
  })

  it('keeps the preview base layer inside [data-werden-ui]', () => {
    const root = dirname(fileURLToPath(import.meta.url))
    const css = readFileSync(join(root, '../src/client/werden-tokens.css'), 'utf8')
    // Preview parity: CJK font stack, heading line-height, reading measure and the shadcn default border color.
    expect(css).toContain('--font-sans-cjk:')
    expect(css).toContain('--leading-ui: 1.5;')
    expect(css).toContain('line-height: var(--leading-heading);')
    expect(css).toContain('line-height: var(--leading-prose);')
    expect(css).toContain('border-color: var(--border);')
    expect(css).toContain('--layout-gutter: 1.5rem;')
    expect(css).toContain('list-style: none;')
    expect(css).not.toMatch(/(^|\n)button\s*\{/)
    expect(css).not.toMatch(/(^|\n)\*\s*\{/)
    expect(css).not.toMatch(/(^|\n)(html|body)\s*[,{]/)

    // Popover portals mount into the pointer-events-none overlay layer; their content must stay interactive,
    // otherwise every composer menu row is visible but unclickable in the real host split layout.
    expect(css).toContain('[data-werden-ui] [data-werden-portal] > * {\n  pointer-events: auto;\n}')

    // Degraded library toast anchors at bottom-right so it never overlaps IngestBanner or top filter bar.
    expect(css).toContain('[data-werden-ui] [data-slot="research-library"] > [data-slot="research-library-degraded"]')
    expect(css).toContain('top: auto;\n  bottom: 1rem;\n  right: 1.25rem;')

    // Compact MECE matrix rules keep headers wrappable and bounded in narrow side drawers.
    expect(css).toContain('[data-werden-ui] [data-slot="mece-matrix"].werden-mece-compact thead th')
    expect(css).toContain('[data-werden-ui] [data-slot="mece-matrix"].werden-mece-compact tbody th[scope="row"]')
    expect(css).toContain('white-space: normal;')
    expect(css).toContain('overflow-wrap: anywhere;')
    expect(css).toContain('max-width: 7.5rem;')
    expect(css).toContain('min-width: 4.5rem;')

    // Law 0 / cordis gate purity: zero #hex, zero rgba(), zero bare :root.
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(css).not.toMatch(/\brgba\s*\(/i)
    expect(css).not.toMatch(/(^|\n)\s*:root\b/)
  })

  it('ships the generated Agent-UI mapping and skin palettes instead of a hand-copied table', () => {
    const root = dirname(fileURLToPath(import.meta.url))
    const css = readFileSync(join(root, '../src/client/registry/styles/agent-ui-themes.css'), 'utf8')
    expect(css).toContain('@theme inline')
    expect(css).toContain('--color-primary: var(--primary);')
    expect(css).toContain('--color-sidebar-foreground: var(--sidebar-foreground);')
    expect(css).toContain('[data-werden-ui],\n[data-werden-ui][data-theme="studio"] {')
    expect(css).toContain('[data-werden-ui].dark,')
    expect(css).toContain('[data-werden-ui][data-theme="caffeine"] {')
    expect(css).toContain('[data-werden-ui][data-theme="mono"].dark {')
    expect(css).not.toContain(':root')
  })

  it('ships the Agent-UI motion classes that the preview page styles globally', () => {
    const root = dirname(fileURLToPath(import.meta.url))
    const motion = readFileSync(join(root, '../src/client/registry/styles/agent-ui-motion.css'), 'utf8')
    expect(motion).toContain('@keyframes fx-text-shimmer')
    expect(motion).toContain('.fx-thinking-star')
    expect(motion).toContain('.fx-thinking-comet')
    expect(motion).toContain('.fx-thinking-shimmer')
    expect(motion).toContain('.fx-mic-bar')
    expect(motion).toContain('prefers-reduced-motion')
    expect(motion).not.toContain('@layer base')
  })
})
