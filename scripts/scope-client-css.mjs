/**
 * Compiles Tailwind utilities for the Werden client bundles and confines every rule to `[data-werden-ui]`.
 *
 * Tailwind is driven through its `compile` API the same way the Agent-UI preview does (`registry-web/app/globals.css`):
 * theme, preflight, utilities, then `tw-animate-css` and the token sheet. The preview gets those layers because it
 * owns the whole page; here every layer is confined to the scope before it reaches the host, so the host page still
 * receives nothing. The compiled CSS is post-processed: layers are flattened, selectors are prefixed,
 * `:root`/`:host`/`html`/`body` become the scope itself, simple utility selectors also get a compound form so they
 * match the scope element itself, and `@keyframes` names get a `werden-` prefix so they cannot collide with host
 * animations. The post-processing mirrors the spike verified on a real DSH host.
 */

import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join } from 'node:path'
import postcss from 'postcss'

export const CLIENT_SCOPE = '[data-werden-ui]'
export const KEYFRAME_PREFIX = 'werden-'

const ROOT_SELECTOR_RE = /^(:root|:host|html|body)(?![\w-])/
const FORBIDDEN_AFTER_SCOPE_RE = /(^|[\s>+~(,])(:root|:host|html|body)(?![\w-])/
const KEYFRAMES_NAME_RE = /(?:^|-)keyframes$/
const ANIMATION_PROP_RE = /^(?:--animate-[\w-]+|(?:-[a-z]+-)?animation(?:-name)?)$/
/** `.h-full`, `.bg-background`, `.hover\:bg-accent:hover` — one class, no combinator or descendant space. */
const SIMPLE_CLASS_SELECTOR_RE = /^\.[^\s>+~]+$/

function isKeyframesRule(rule) {
  return rule.parent?.type === 'atrule' && KEYFRAMES_NAME_RE.test(rule.parent.name)
}

/** Nested rules (`&:hover` below a utility class) inherit the scope from their parent rule. */
function hasRuleAncestor(rule) {
  for (let node = rule.parent; node; node = node.parent) {
    if (node.type === 'rule') return true
  }
  return false
}

function scopeSelector(selector) {
  const trimmed = selector.trim()
  if (trimmed.startsWith(CLIENT_SCOPE)) return [trimmed]
  if (ROOT_SELECTOR_RE.test(trimmed)) return [trimmed.replace(ROOT_SELECTOR_RE, CLIENT_SCOPE)]
  const scoped = `${CLIENT_SCOPE} ${trimmed}`
  // The workbench roots (sidebar column and stage) carry `data-werden-ui` themselves, and their layout
  // utilities (`h-full`, `flex`, `bg-background`) live on that same element. A descendant selector never
  // matches it, so a single-class selector also gets the compound form `[data-werden-ui].h-full`.
  if (SIMPLE_CLASS_SELECTOR_RE.test(trimmed)) return [scoped, `${CLIENT_SCOPE}${trimmed}`]
  return [scoped]
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function findUnscopedSelectors(root) {
  const offenders = []
  root.walkRules(rule => {
    if (isKeyframesRule(rule) || hasRuleAncestor(rule)) return
    for (const selector of rule.selectors) {
      const trimmed = selector.trim()
      if (!trimmed.startsWith(CLIENT_SCOPE)) {
        offenders.push(trimmed)
      } else if (FORBIDDEN_AFTER_SCOPE_RE.test(trimmed.slice(CLIENT_SCOPE.length))) {
        offenders.push(trimmed)
      }
    }
  })
  return offenders
}

/**
 * Post-process compiled Tailwind CSS.
 * Returns the scoped CSS plus what was renamed: `keyframes` (final names), `properties` (`@property` names).
 * Throws when a selector remains that is not confined to `[data-werden-ui]`.
 */
export function scopeCompiledCss(cssText) {
  const root = postcss.parse(cssText)

  const originalKeyframes = new Set()
  root.walkAtRules(rule => {
    if (KEYFRAMES_NAME_RE.test(rule.name) && !rule.params.startsWith(KEYFRAME_PREFIX)) {
      originalKeyframes.add(rule.params)
    }
  })

  root.walkAtRules('layer', rule => {
    if (rule.nodes === undefined) rule.remove()
  })
  root.walkAtRules('layer', rule => {
    rule.replaceWith(rule.nodes)
  })

  let prefixedSelectors = 0
  root.walkRules(rule => {
    if (isKeyframesRule(rule) || hasRuleAncestor(rule)) return
    const next = [...new Set(rule.selectors.flatMap(scopeSelector))]
    prefixedSelectors += next.length
    rule.selectors = next
  })

  const keyframes = []
  root.walkAtRules(rule => {
    if (!KEYFRAMES_NAME_RE.test(rule.name)) return
    if (!rule.params.startsWith(KEYFRAME_PREFIX)) rule.params = `${KEYFRAME_PREFIX}${rule.params}`
    keyframes.push(rule.params)
  })

  if (originalKeyframes.size > 0) {
    const names = [...originalKeyframes].sort((a, b) => b.length - a.length).map(escapeRegExp)
    const referenceRe = new RegExp(`(^|[\\s,])(${names.join('|')})(?=[\\s,;]|$)`, 'g')
    root.walkDecls(decl => {
      if (ANIMATION_PROP_RE.test(decl.prop)) {
        decl.value = decl.value.replace(referenceRe, `$1${KEYFRAME_PREFIX}$2`)
      }
    })
  }

  const properties = []
  root.walkAtRules('property', rule => {
    properties.push(rule.params)
  })

  const offenders = findUnscopedSelectors(root)
  if (offenders.length > 0) {
    throw new Error(`unscoped selectors remain after scoping: ${[...new Set(offenders)].join(' | ')}`)
  }

  return { css: root.toString(), keyframes, properties, prefixedSelectors }
}

function resolveTailwindPaths(tailwindRoot) {
  const base = tailwindRoot ?? dirname(dirname(createRequire(import.meta.url).resolve('tailwindcss/package.json')))
  const nested = join(base, 'tailwindcss')
  if (existsSync(join(nested, 'package.json'))) return { modulesDir: base, packageDir: nested }
  return { modulesDir: dirname(base), packageDir: base }
}

/** `node_modules` directories that hold the workspace's own dependencies (tw-animate-css and the like). */
function packageSearchDirs() {
  const paths = createRequire(import.meta.url).resolve.paths('') ?? []
  return paths.filter(dir => existsSync(dir))
}

/**
 * Resolve a bare stylesheet import (for example `tw-animate-css`) to the file its manifest designates.
 * The package's `exports["."].style` wins, then `style`, then `main`; a subpath import resolves directly.
 */
export function resolvePackageStylesheet(spec, searchDirs = packageSearchDirs()) {
  const parts = spec.split('/')
  const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
  const subpath = spec.slice(name.length).replace(/^\//, '')
  for (const dir of searchDirs) {
    const pkgDir = join(dir, ...name.split('/'))
    const manifestPath = join(pkgDir, 'package.json')
    if (!existsSync(manifestPath)) continue
    if (subpath.length > 0) return existsSync(join(pkgDir, subpath)) ? join(pkgDir, subpath) : null
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    const declared = manifest.exports?.['.']?.style ?? manifest.style ?? manifest.main
    return typeof declared === 'string' ? join(pkgDir, declared) : null
  }
  return null
}

function extractCandidates(classNames) {
  const set = new Set()
  for (const entry of classNames) {
    for (const token of String(entry).split(/\s+/)) {
      if (token) set.add(token)
    }
  }
  return [...set]
}

/**
 * Compile `classNames` (whitespace separated strings are fine) against the same layers the Agent-UI preview loads.
 * `tokenCss` is appended after the imports (`@theme inline { ... }` mappings, `:root { ... }` token values and the
 * motion rules synced from Agent-UI). `tailwindRoot` is the `node_modules` directory holding `tailwindcss/`, or the
 * package directory itself; it defaults to the copy this workspace resolves.
 */
export async function compileScopedUtilities({ classNames, tokenCss = '', tailwindRoot } = {}) {
  const { modulesDir, packageDir } = resolveTailwindPaths(tailwindRoot)
  const requireFromTailwind = createRequire(join(packageDir, 'package.json'))
  const { compile } = requireFromTailwind('tailwindcss')
  const searchDirs = packageSearchDirs()

  // Same order as `registry-web/app/globals.css`: preflight before utilities, `tw-animate-css` unlayered after them.
  const input = [
    '@import "tailwindcss/theme.css" layer(theme);',
    '@import "tailwindcss/preflight.css" layer(base);',
    '@import "tailwindcss/utilities.css" layer(utilities);',
    '@import "tw-animate-css";',
    tokenCss,
  ].join('\n')

  const compiler = await compile(input, {
    base: modulesDir,
    async loadStylesheet(id, base) {
      if (id.startsWith('tailwindcss/')) {
        const path = join(modulesDir, id)
        return { path, base: dirname(path), content: readFileSync(path, 'utf8') }
      }
      if (id.startsWith('.') || isAbsolute(id)) {
        const path = join(base, id)
        return { path, base: dirname(path), content: readFileSync(path, 'utf8') }
      }
      const resolved = resolvePackageStylesheet(id, searchDirs)
      if (resolved === null) {
        throw new Error(`cannot resolve stylesheet "${id}" from ${searchDirs.join(', ') || '(no node_modules found)'}`)
      }
      return { path: resolved, base: dirname(resolved), content: readFileSync(resolved, 'utf8') }
    },
  })

  const candidates = extractCandidates(classNames ?? [])
  // `build` accumulates candidates across calls, so the baseline must be taken first.
  const baseline = compiler.build([])
  const raw = compiler.build(candidates)
  return {
    ...scopeCompiledCss(raw),
    candidates,
    hasUtilities: raw !== baseline,
  }
}
