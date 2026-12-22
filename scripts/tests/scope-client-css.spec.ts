import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compileScopedUtilities, scopeCompiledCss } from '../scope-client-css.mjs'

const SCOPE = '[data-werden-ui]'

const COMPILED_FIXTURE = `
@layer theme, base, utilities;
@layer theme {
  :root, :host {
    --background: oklch(0.99 0 0);
    --animate-spin: spin 1s linear infinite;
  }
}
@layer utilities {
  .animate-spin { animation: var(--animate-spin); }
  .pulse { animation: pulse 2s ease-in-out infinite, spin 1s linear; }
  .bg-background { background-color: var(--background); }
  .hover\\:bg-background { &:hover { background-color: var(--background); } }
}
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes pulse { 50% { opacity: 0.5; } }
@property --tw-shadow { syntax: "*"; inherits: false; }
`

function topLevelSelectors(css: string): string[] {
  return [...css.matchAll(/(^|\})\s*([^{}@]+)\{/g)].map(match => match[2]!.trim()).filter(Boolean)
}

describe('scopeCompiledCss', () => {
  const result = scopeCompiledCss(COMPILED_FIXTURE)

  it('turns :root and :host into the scope and prefixes utility selectors', () => {
    expect(result.css).toContain(`${SCOPE} {\n    --background: oklch(0.99 0 0);`)
    expect(result.css).toContain(`${SCOPE} .bg-background, ${SCOPE}.bg-background {`)
    expect(result.css).toContain(`${SCOPE} .animate-spin, ${SCOPE}.animate-spin {`)
    expect(result.css).not.toMatch(/:root|:host/)
  })

  it('flattens @layer blocks and drops layer ordering statements', () => {
    expect(result.css).not.toContain('@layer')
  })

  it('keeps nested rules nested instead of prefixing them a second time', () => {
    expect(result.css).toContain('&:hover {')
    expect(result.css).not.toContain(`${SCOPE} &`)
  })

  it('prefixes @keyframes names and rewrites animation references, including --animate-* tokens', () => {
    expect(result.keyframes.sort()).toEqual(['werden-pulse', 'werden-spin'])
    expect(result.css).toContain('@keyframes werden-spin')
    expect(result.css).toContain('@keyframes werden-pulse')
    expect(result.css).toContain('--animate-spin: werden-spin 1s linear infinite;')
    expect(result.css).toContain('animation: werden-pulse 2s ease-in-out infinite, werden-spin 1s linear;')
    expect(result.css).not.toMatch(/animation:[^;]*[\s,:]spin\b(?!-)/)
    expect(result.css).not.toContain('werden-werden-')
  })

  it('records @property names for assertions', () => {
    expect(result.properties).toEqual(['--tw-shadow'])
  })

  it('emits no ordinary selector outside the scope', () => {
    for (const selector of topLevelSelectors(result.css)) {
      expect(selector.startsWith(SCOPE) || /^(from|to|\d+%)/.test(selector) || selector.startsWith('&')).toBe(true)
    }
  })

  it('maps html/body prefixes onto the scope and scopes compound root selectors', () => {
    const out = scopeCompiledCss('html .a, body.dark { color: red } :root.dark { color: blue }').css
    expect(out).toContain(`${SCOPE} .a, ${SCOPE}.dark {`)
    expect(out).toContain(`${SCOPE}.dark {`)
  })

  it('also emits the compound form for single-class selectors so the scope element itself matches', () => {
    const out = scopeCompiledCss('.h-full { height: 100% }\n.bg-background { color: red }').css
    expect(out).toContain(`${SCOPE} .h-full, ${SCOPE}.h-full {`)
    expect(out).toContain(`${SCOPE} .bg-background, ${SCOPE}.bg-background {`)
  })

  it('leaves descendant, combinator and multi-element selectors as one scoped selector', () => {
    const out = scopeCompiledCss('.prose p { margin: 0 }\n.a:hover .b { color: red }\n.c > .d { color: blue }').css
    expect(out).toContain(`${SCOPE} .prose p {`)
    expect(out).toContain(`${SCOPE} .a:hover .b {`)
    expect(out).toContain(`${SCOPE} .c > .d {`)
    expect(out).not.toContain(`${SCOPE}.prose p`)
    expect(out).not.toContain(`${SCOPE}.c >`)
  })

  it('stays idempotent with compound selectors', () => {
    const once = scopeCompiledCss('.h-full { height: 100% }').css
    expect(scopeCompiledCss(once).css).toBe(once)
  })

  it('is idempotent on already scoped CSS', () => {
    expect(scopeCompiledCss(result.css).css).toBe(result.css)
  })

  it('rejects a bare * or html/body rule that survives scoping', () => {
    const forbidden = `${SCOPE} body { margin: 0 }`
    expect(() => scopeCompiledCss(forbidden)).toThrow('unscoped selectors remain')
  })
})

describe('compileScopedUtilities', () => {
  const tokenCss = `
@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
}
:root {
  --background: oklch(0.985 0.012 85);
  --foreground: oklch(0.22 0.02 85);
}
`

  it('compiles the preview layers (scoped preflight, utilities, tw-animate) without leaking to the host', async () => {
    const out = await compileScopedUtilities({
      classNames: ['bg-background text-foreground', 'rounded-xl animate-spin hover:bg-background'],
      tokenCss,
    })
    expect(out.hasUtilities).toBe(true)
    expect(out.css).toContain(`${SCOPE} .bg-background, ${SCOPE}.bg-background {`)
    expect(out.css).toContain(`${SCOPE} .text-foreground, ${SCOPE}.text-foreground {`)
    expect(out.css).toContain(`${SCOPE} {\n  --background: oklch(0.985 0.012 85);`)
    expect(out.keyframes).toContain('werden-spin')
    expect(out.css).toContain('animation: var(--animate-spin)')
    expect(out.css).toContain('--animate-spin: werden-spin 1s linear infinite')
    expect(out.css).not.toMatch(/(^|\n)\s*(html|body|\*|:root|:host)[\s,{]/)
    expect(out.css).not.toContain('@layer')
  })

  it('confines the preflight reset and the tw-animate utilities to the scope as well', async () => {
    const out = await compileScopedUtilities({ classNames: ['animate-in fade-in-0'], tokenCss })
    expect(out.css).toContain(`${SCOPE} *`)
    expect(out.css).toContain('box-sizing: border-box')
    expect(out.css).toContain('border: 0 solid')
    expect(out.css).toContain(`${SCOPE} .animate-in`)
    expect(out.css).toContain(`${SCOPE} .fade-in-0`)
    expect(out.keyframes).toContain('werden-enter')
    expect(out.css).not.toMatch(/(^|\n)\s*(html|body|\*|:root|:host)[\s,{]/)
  })

  it('reports no utilities when no class name is a Tailwind candidate', async () => {
    const out = await compileScopedUtilities({ classNames: ['my-custom-widget', 'another-one'], tokenCss })
    expect(out.hasUtilities).toBe(false)
  })

  it('accepts the node_modules directory or the package directory as tailwindRoot', async () => {
    const pkgDir = dirname(createRequire(import.meta.url).resolve('tailwindcss/package.json'))
    const fromPackage = await compileScopedUtilities({ classNames: ['flex'], tokenCss, tailwindRoot: pkgDir })
    const fromModules = await compileScopedUtilities({ classNames: ['flex'], tokenCss, tailwindRoot: dirname(pkgDir) })
    expect(fromPackage.css).toContain(`${SCOPE} .flex, ${SCOPE}.flex {`)
    expect(fromModules.css).toBe(fromPackage.css)
  })
})
