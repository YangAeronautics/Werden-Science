/**
 * Builds DSH Web Client closure-factory bundles (`lib/client.js` + `lib/client.js.map`)
 * for all `packages/client/*` workspace members declaring `dsh.client.platform = "web"`.
 *
 * Mirrors DSH's `packages/client/tsdown.client.ts` & `ds-bot/scripts/build-client.mjs`:
 * wraps compiled CJS module bodies inside `window.__ModuleLoader__.load({ id, factory })`
 * while keeping DSH shell-seeded platform modules and Cordis DI packages external.
 * A package listing `react` in `dependencies` (the ui-kit) bundles its own React 19; every other package
 * externalizes the host's `react` / `react-dom`.
 * Tailwind classes found in `src/client` className strings are compiled into a `[data-werden-ui]`-scoped
 * `lib/werden.css`, also exported from the factory as `werdenStylesheet`.
 */

import { existsSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { HOST_SEED_MODULES, REACT_RUNTIME_MODULES } from './client-host-modules.mjs'
import { compileScopedUtilities, scopeCompiledCss } from './scope-client-css.mjs'
import { cleanRoomClientPlugins } from './ui-clean-room.mjs'

const ROOT_DIR = resolve(import.meta.dirname, '..')

const UI_KIT_TOKENS_REL = 'packages/client/ui-kit/src/client/werden-tokens.css'
/** `@theme inline` mapping and skin palettes generated from the Agent-UI registry (`ui:sync -- --themes`). */
const UI_KIT_THEMES_REL = 'packages/client/ui-kit/src/client/registry/styles/agent-ui-themes.css'
/** Motion classes synced from the Agent-UI preview page (`registry-web/app/globals.css` §5). */
const UI_KIT_MOTION_REL = 'packages/client/ui-kit/src/client/registry/styles/agent-ui-motion.css'
/** Cross-shell token harmony (forum mapping, stage surface, icon stroke) (appended last so they win specificity ties). */
const UI_KIT_CROSS_SHELL_REL = 'packages/client/ui-kit/src/client/registry/styles/research-cross-shell.css'

/** Host-provided modules the shell has historically exposed beyond the gate's seed list. */
const EXTRA_PLATFORM_EXTERNALS = [
  '@deepseek-ai/dsh-client-ui-sidebar-right',
  '@deepseek-ai/dsh-client-resources',
]

function bundlesOwnReact(manifest) {
  return typeof manifest.dependencies?.react === 'string'
}

export function resolveExternals(manifest) {
  const injectedClients = Array.isArray(manifest.dsh.client.inject) ? manifest.dsh.client.inject : []
  const declared = Array.isArray(manifest.dsh.client.external) ? manifest.dsh.client.external : []
  const reactModules = new Set(REACT_RUNTIME_MODULES)
  const platform = [...HOST_SEED_MODULES, ...EXTRA_PLATFORM_EXTERNALS, ...REACT_RUNTIME_MODULES]
  const kept = bundlesOwnReact(manifest) ? platform.filter(id => !reactModules.has(id)) : platform
  return [
    ...new Set([...kept, ...declared, ...injectedClients, ...injectedClients.map(id => `${id}/client`)]),
  ]
}

function findMatchingBrace(source, openIndex) {
  let depth = 0
  for (let i = openIndex; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1
    else if (source[i] === '}') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return source.length - 1
}

function stringLiteralsIn(code) {
  const out = []
  for (const match of code.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)) {
    const text = match[1] ?? match[2] ?? match[3] ?? ''
    out.push(text.replace(/\$\{[^}]*\}/g, ' '))
  }
  return out
}

const BARE_UTILITIES = new Set([
  'absolute',
  'block',
  'border',
  'collapse',
  'container',
  'contents',
  'filter',
  'fixed',
  'flex',
  'grid',
  'group',
  'hidden',
  'inline',
  'invisible',
  'isolate',
  'italic',
  'outline',
  'peer',
  'relative',
  'resize',
  'ring',
  'shadow',
  'sr-only',
  'static',
  'sticky',
  'table',
  'transform',
  'transition',
  'truncate',
  'underline',
  'visible',
])

const CLASS_TOKEN_RE = /^[A-Za-z0-9_*'@+~^$:[\]().!%/,&>=-]+$/

function utilityTokens(literal) {
  const words = literal.split(/\s+/).filter(Boolean)
  const tokens = []
  for (const token of words) {
    if (token.length > 160 || !CLASS_TOKEN_RE.test(token)) continue
    if (/[-:/[\]]/.test(token) || BARE_UTILITIES.has(token)) tokens.push(token)
  }
  return { words, tokens }
}

/**
 * Class strings that are not written on a `className` attribute: `cva(...)` variants
 * and constants such as `rowClass` that get passed into `cn()`.
 * A sentence that merely mentions one utility is left out.
 */
export function extractDesignClassLiterals(source) {
  const out = []
  for (const literal of stringLiteralsIn(source)) {
    const { words, tokens } = utilityTokens(literal)
    if (tokens.length === 0 || tokens.length * 2 < words.length) continue
    out.push(tokens.join(' '))
  }
  return out
}

/** Class name strings from `className="..."`, `className={...}` and `className: ...` in a source file. */
export function extractClassNames(source) {
  const out = []
  for (const match of source.matchAll(/\bclassName\s*[=:]\s*/g)) {
    const start = match.index + match[0].length
    const lead = source[start]
    if (lead === '{') {
      out.push(...stringLiteralsIn(source.slice(start + 1, findMatchingBrace(source, start))))
    } else if (lead === '"' || lead === "'" || lead === '`') {
      const end = source.indexOf(lead, start + 1)
      if (end > start) out.push(...stringLiteralsIn(source.slice(start, end + 1)))
    }
  }
  return out
}

function collectClassNames(pkgDir) {
  const out = []
  for (const rel of globSync('src/client/**/*.{ts,tsx}', { cwd: pkgDir }).sort()) {
    const source = readFileSync(join(pkgDir, rel), 'utf8')
    out.push(...extractClassNames(source), ...extractDesignClassLiterals(source))
  }
  return out
}

function readTokenCss(rootDir, pkgDir) {
  const intakeCss = join(pkgDir, 'src/client/topic-intake/style.css')
  for (const candidate of [join(pkgDir, 'src/client/werden-tokens.css'), join(rootDir, UI_KIT_TOKENS_REL)]) {
    if (existsSync(candidate)) return [readFileSync(candidate, 'utf8'), existsSync(intakeCss) ? readFileSync(intakeCss, 'utf8') : ''].join('\n')
  }
  return ''
}

function readMotionCss(rootDir, pkgDir) {
  for (const candidate of [
    join(pkgDir, 'src/client/registry/styles/agent-ui-motion.css'),
    join(rootDir, UI_KIT_MOTION_REL),
  ]) {
    if (existsSync(candidate)) return readFileSync(candidate, 'utf8')
  }
  return ''
}

function readThemesCss(rootDir, pkgDir) {
  for (const candidate of [
    join(pkgDir, 'src/client/registry/styles/agent-ui-themes.css'),
    join(rootDir, UI_KIT_THEMES_REL),
  ]) {
    if (existsSync(candidate)) return readFileSync(candidate, 'utf8')
  }
  return ''
}

function readKatexCss(pkgDir, manifest) {
  if (typeof manifest?.dependencies?.katex !== 'string') return ''
  try {
    const req = createRequire(join(pkgDir, 'package.json'))
    const katexCssPath = req.resolve('katex/dist/katex.min.css')
    // Strip @font-face rules with relative fonts/*.woff2 URLs that are not served by the host shell,
    // while keeping every KaTeX layout rule (fractions, roots, display blocks, sr-only .katex-mathml).
    const raw = readFileSync(katexCssPath, 'utf8').replace(/@font-face\s*\{[^}]*\}/g, '')
    return scopeCompiledCss(raw).css
  } catch (error) {
    throw new Error(`${manifest.name}: failed to scope katex/dist/katex.min.css: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export async function buildClientBundles(rootDir = ROOT_DIR) {
  const clientManifests = globSync('packages/client/*/package.json', { cwd: rootDir }).sort()
  const built = []

  for (const manifestRel of clientManifests) {
    const pkgDir = join(rootDir, dirname(manifestRel))
    const manifest = JSON.parse(readFileSync(join(rootDir, manifestRel), 'utf8'))
    if (manifest?.dsh?.client?.platform !== 'web') continue

    const entryRel = existsSync(join(pkgDir, 'src/client/index.tsx'))
      ? 'src/client/index.tsx'
      : 'src/client/index.ts'
    if (!existsSync(join(pkgDir, entryRel))) {
      throw new Error(`${dirname(manifestRel)}: missing ${entryRel} for dsh.client bundle`)
    }

    const externals = resolveExternals(manifest)

    const result = await build({
      absWorkingDir: pkgDir,
      entryPoints: [entryRel],
      bundle: true,
      format: 'cjs',
      platform: 'browser',
      target: 'es2022',
      sourcemap: 'external',
      outdir: 'lib',
      entryNames: 'client',
      external: externals,
      plugins: cleanRoomClientPlugins(rootDir),
      define: { 'process.env.NODE_ENV': '"production"' },
      charset: 'utf8',
      write: false,
      logLevel: 'silent',
    })

    const jsOut = result.outputFiles.find(f => f.path.endsWith('client.js'))
    const mapOut = result.outputFiles.find(f => f.path.endsWith('client.js.map'))
    if (!jsOut) {
      throw new Error(`${manifest.name}: esbuild produced no client.js output`)
    }

    const classNames = collectClassNames(pkgDir)
    const crossShellCss = join(rootDir, UI_KIT_CROSS_SHELL_REL)
    const tokenCss = [
      readThemesCss(rootDir, pkgDir),
      readTokenCss(rootDir, pkgDir),
      readMotionCss(rootDir, pkgDir),
      existsSync(crossShellCss) ? readFileSync(crossShellCss, 'utf8') : '',
    ].filter(Boolean).join('\n')
    const scoped =
      classNames.length > 0
        ? await compileScopedUtilities({ classNames, tokenCss })
        : null
    const katexCss = readKatexCss(pkgDir, manifest)
    const stylesheet = scoped?.hasUtilities
      ? [scoped.css, katexCss].filter(Boolean).join('\n')
      : katexCss || null
    const stylesheetExport = stylesheet
      ? [`    module.exports.werdenStylesheet = ${JSON.stringify(stylesheet)};`]
      : []

    const wrapped = [
      '// Generated by scripts/build-client-bundles.mjs — do not edit by hand.',
      'window.__ModuleLoader__.load({',
      `  id: ${JSON.stringify(manifest.name)},`,
      '  factory: (require) => {',
      '    const module = { exports: {} };',
      '    const exports = module.exports;',
      jsOut.text.replace(/\/\/# sourceMappingURL=.*$/m, '').trimEnd(),
      ...stylesheetExport,
      "    return Object.defineProperty({ ...module.exports }, Symbol.toStringTag, { value: 'Module' });",
      '  },',
      '});',
      '//# sourceMappingURL=client.js.map',
      '',
    ].join('\n')

    mkdirSync(join(pkgDir, 'lib'), { recursive: true })
    writeFileSync(join(pkgDir, 'lib/client.js'), wrapped, 'utf8')
    if (stylesheet) {
      writeFileSync(join(pkgDir, 'lib/werden.css'), stylesheet, 'utf8')
    } else {
      rmSync(join(pkgDir, 'lib/werden.css'), { force: true })
    }
    if (mapOut) {
      writeFileSync(join(pkgDir, 'lib/client.js.map'), mapOut.text, 'utf8')
    }
    built.push(manifest.name)
  }

  return built
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const built = await buildClientBundles()
  console.log(`Built ${built.length} DSH client bundle(s): ${built.join(', ')}`)
}
