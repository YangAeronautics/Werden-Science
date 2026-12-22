/**
 * Synchronize or inspect curated Shadcn v4 components & OKLCH themes from the read-only upstream
 * Custom Registry (`YangAeronautics/Agent-UI`, directory `registry-web/`) into `packages/client/ui-kit`.
 *
 * Registry root resolution order:
 *   1. `WERDEN_SHADCN_REGISTRY_DIR` (explicit override, always wins)
 *   2. the first entry of `REGISTRY_ROOT_CANDIDATES` that actually contains `registry.json`
 *
 * Synced files keep their path below `registry/` and land in
 * `packages/client/ui-kit/src/client/registry/`; `ui-sync.lock.json` records the upstream commit and
 * a sha256 per source file so `--check` can catch hand edits to synced files.
 *
 * Usage:
 *   pnpm run ui:sync -- --list
 *   pnpm run ui:sync -- --item button     (syncs the item plus its registryDependencies closure)
 *   pnpm run ui:sync -- --item button --base <commit> --target <commit>
 *     (3-way sync of changed source files only; pins each affected file, not the global baseline)
 *   pnpm run ui:sync -- --integration material-library  (replay pinned recipe before unrelated deltas)
 *   pnpm run ui:sync -- --check           (offline: verifies synced files against the lock file)
 *   add `--root <dir>` to target another workspace root (used by tests)
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { applyUiRightsReview } from './ui-rights-policy.mjs'

const ROOT_DIR = resolve(import.meta.dirname, '..')

export const UI_KIT_DIR = 'packages/client/ui-kit'
export const SYNC_DEST_DIR = `${UI_KIT_DIR}/src/client/registry`
export const SYNC_LOCK_FILE = `${UI_KIT_DIR}/ui-sync.lock.json`
/** Preview-page global styles: the motion classes live here, not in the registry item `css` fields. */
export const AGENT_UI_GLOBALS_SOURCE = 'app/globals.css'
export const AGENT_UI_MOTION_DEST = `${SYNC_DEST_DIR}/styles/agent-ui-motion.css`
/** The `@theme inline` mapping and the skin palettes, generated from the preview globals and the theme items. */
export const AGENT_UI_THEMES_DEST = `${SYNC_DEST_DIR}/styles/agent-ui-themes.css`
/** The same palettes as a typed module, so `buildScopedThemeCss` never carries a hand-copied second copy. */
export const UI_KIT_THEME_VARS_REL = `${UI_KIT_DIR}/src/client/theme-vars.generated.ts`
/** Studio is the preview's default skin, so it also supplies the bare `[data-werden-ui]` values. */
export const THEME_SKIN_ORDER = Object.freeze(['studio', 'caffeine', 'mono'])

/**
 * Known checkout locations of the upstream registry, probed in order when no explicit override is set:
 * a temporary clone fallback and a repository-relative sibling checkout.
 */
export const REGISTRY_ROOT_CANDIDATES = Object.freeze([
  '/agent/repos/Agent-UI/registry-web',
  '/tmp/refs/Agent-UI/registry-web',
  resolve(ROOT_DIR, '..', 'Agent-UI', 'registry-web'),
])

export function resolveRegistryRoot({ env = process.env, exists = existsSync } = {}) {
  const override = env.WERDEN_SHADCN_REGISTRY_DIR
  if (typeof override === 'string' && override.trim().length > 0) {
    return resolve(override.trim())
  }
  const detected = REGISTRY_ROOT_CANDIDATES.find(candidate => exists(join(candidate, 'registry.json')))
  return resolve(detected ?? REGISTRY_ROOT_CANDIDATES[0])
}

export function loadRegistryCatalog(registryRoot = resolveRegistryRoot()) {
  const registryJsonPath = join(registryRoot, 'registry.json')
  if (!existsSync(registryJsonPath)) {
    throw new Error(
      `Agent-UI registry.json not found at ${registryJsonPath} (set WERDEN_SHADCN_REGISTRY_DIR to override; auto-detected locations: ${REGISTRY_ROOT_CANDIDATES.join(', ')})`,
    )
  }
  const parsed = JSON.parse(readFileSync(registryJsonPath, 'utf8'))
  return Array.isArray(parsed.items) ? parsed.items : []
}

/**
 * Resolve `itemName` plus everything it reaches through `registryDependencies`.
 * Returns the item objects sorted by name so the result does not depend on traversal order.
 */
export function collectClosure(itemName, items) {
  const byName = new Map(items.map(item => [item.name, item]))
  const seen = new Map()
  const normalizeDep = raw => {
    const match = /^https?:\/\/[^/]+\/(?:[^/]+\/)*r\/([^/]+)\.json$/.exec(raw)
    return match ? match[1] : raw
  }
  const visit = (rawName, requiredBy) => {
    const name = normalizeDep(rawName)
    if (seen.has(name)) return
    const item = byName.get(name)
    if (!item) {
      throw new Error(
        requiredBy
          ? `Registry item "${rawName}" (required by "${requiredBy}") not found in Agent-UI registry.json`
          : `Registry item "${rawName}" not found in Agent-UI registry.json`,
      )
    }
    seen.set(name, item)
    for (const dep of item.registryDependencies ?? []) visit(dep, name)
  }
  visit(itemName, null)
  return [...seen.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

const ALIAS_DIRS = ['ui', 'hooks', 'lib', 'motion', 'blocks']
const REGISTRY_ALIAS_RE = new RegExp(`^@/registry/((?:${ALIAS_DIRS.join('|')})/.+)$`)
const LEGACY_ALIASES = [
  [/^@\/components\/ui\/(.+)$/, 'ui/$1'],
  [/^@\/lib\/(.+)$/, 'lib/$1'],
]
const KNOWN_SOURCE_EXTS = new Set(['.ts', '.tsx', '.json', '.css', '.js', '.mjs', '.svg'])
const MODULE_SPECIFIER_RE = /(\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\n]+)\2/g

function toPosix(path) {
  return path.split(sep).join('/')
}

function relativeSpecifier(fromFile, targetPath) {
  const rel = toPosix(relative(dirname(fromFile), targetPath))
  return rel.startsWith('.') ? rel : `./${rel}`
}

function withSourceExtension(basePath, exists) {
  for (const ext of ['.tsx', '.ts']) {
    if (exists(`${basePath}${ext}`)) return `${basePath}${ext}`
  }
  for (const ext of ['.tsx', '.ts']) {
    if (exists(join(basePath, `index${ext}`))) return join(basePath, `index${ext}`)
  }
  return null
}

/**
 * Rewrite Next.js registry `@/registry/*` aliases and extensionless relative imports into relative
 * specifiers that carry the real `.ts` / `.tsx` extension of the file they point to.
 *
 * `fromFile` is the absolute destination path of the file being rewritten and `destRoot` the absolute
 * directory mirroring the upstream `registry/` folder. The target extension is probed through `exists`
 * (defaults to the file system); pass a predicate that also knows files not yet written to disk.
 */
export function rewriteRegistryImports(source, { fromFile, destRoot, exists = existsSync }) {
  return source.replace(MODULE_SPECIFIER_RE, (whole, lead, quote, spec) => {
    let alias = null
    const registryMatch = REGISTRY_ALIAS_RE.exec(spec)
    if (registryMatch) {
      alias = registryMatch[1]
    } else {
      for (const [pattern, replacement] of LEGACY_ALIASES) {
        if (pattern.test(spec)) {
          alias = spec.replace(pattern, replacement)
          break
        }
      }
    }

    if (alias !== null) {
      const target = withSourceExtension(join(destRoot, alias), exists)
      if (!target) {
        throw new Error(`${fromFile}: cannot resolve "${spec}" to a .ts/.tsx file below ${destRoot}`)
      }
      return `${lead}${quote}${relativeSpecifier(fromFile, target)}${quote}`
    }

    if (spec.startsWith('./') || spec.startsWith('../')) {
      if (KNOWN_SOURCE_EXTS.has(extname(spec))) return whole
      const target = withSourceExtension(resolve(dirname(fromFile), spec), exists)
      if (!target) {
        throw new Error(`${fromFile}: cannot resolve relative import "${spec}" to a .ts/.tsx file`)
      }
      return `${lead}${quote}${relativeSpecifier(fromFile, target)}${quote}`
    }

    return whole
  })
}

/**
 * Narrowly adapt synced upstream registry sources for Werden's strict TypeScript settings
 * (`exactOptionalPropertyTypes` and `noUncheckedIndexedAccess`) when upstream omits them.
 */
export function rewriteRegistryStrictTs(source, relPath) {
  if (relPath === 'registry/ui/underline-tabs.tsx') {
    return source.replace(
      /^(\s*)tone,\n\1activeValue,\n\1openValue: currentMenu,$/m,
      '$1tone,\n$1...(activeValue !== undefined ? { activeValue } : {}),\n$1openValue: currentMenu,',
    )
  }
  if (relPath === 'registry/blocks/agent-ui/tex-visual-editor.tsx') {
    return source
      .replace(/^(\s*)files=\{files\}$/gm, '$1{...(files ? { files } : {})}')
      .replace(/^(\s*)onChange=\{onChange\}$/gm, '$1{...(onChange ? { onChange } : {})}')
      .replace(
        '<PreambleCard source={source} doc={doc} onChange={onChange} />',
        '<PreambleCard source={source} doc={doc} {...(onChange ? { onChange } : {})} />',
      )
      .replace(
        /(end=\{node\.end\}\n\s*source=\{source\}\n\s*)\{\.\.\.\(onChange \? \{ onChange \} : \{\}\)\}/,
        '$1onChange={onChange}',
      )
      .replace(/^(\s*)onChangeFile=\{onChangeFile\}$/gm, '$1{...(onChangeFile ? { onChangeFile } : {})}')
      .replace(
        /^(\s*)onChange=\{onChangeFile \? \(next\) => onChangeFile\(resolved, next\) : undefined\}$/gm,
        '$1{...(onChangeFile ? { onChange: (next) => onChangeFile(resolved, next) } : {})}',
      )
  }
  if (relPath === 'registry/lib/tex-document.ts') {
    return source.replace(
      'args.length > 0 ? args[args.length - 1].end : cursor',
      'args.at(-1)?.end ?? cursor',
    )
  }
  if (relPath === 'registry/blocks/agent-ui/research-workbench/research-library.tsx') {
    return source.replace(
      'const [degradedToastVisible, setDegradedToastVisible] = React.useState<boolean>(',
      'const [, setDegradedToastVisible] = React.useState<boolean>(',
    )
  }
  if (relPath === 'registry/blocks/agent-ui/research-workbench/research-workbench.tsx') {
    return source.replace(
      /^(\s*)shellVariant = "inset",$/m,
      '$1shellVariant: _shellVariant = "inset",',
    )
  }
  return source
}

function sha256(content) {
  return createHash('sha256').update(content).digest('hex')
}

function sortKeys(record) {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

/**
 * Commit of the upstream checkout that holds `registryRoot`, or "unknown". The checkout root is the registry
 * root's parent or grandparent; a repository that merely encloses the path (for example this one) is not trusted.
 */
export function readUpstreamCommit(registryRoot) {
  const realRoot = existsSync(registryRoot) ? realpathSync(registryRoot) : resolve(registryRoot)
  for (const candidate of [dirname(realRoot), dirname(dirname(realRoot))]) {
    if (!existsSync(join(candidate, '.git'))) continue
    const result = spawnSync('git', ['rev-parse', '--show-toplevel', 'HEAD'], { cwd: candidate, encoding: 'utf8' })
    if (result.status !== 0) continue
    const [top, head] = result.stdout.trim().split(/\r?\n/)
    if (top && realpathSync(top) === realpathSync(candidate) && /^[0-9a-f]{40}$/.test(head ?? '')) return head
  }
  return 'unknown'
}

function registryRelPath(fileSpec, itemName) {
  const relPath = toPosix(typeof fileSpec === 'string' ? fileSpec : fileSpec.path)
  if (!relPath.startsWith('registry/') || relPath.includes('\\') || relPath.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error(`Registry item "${itemName}" file "${relPath}" is not below registry/`)
  }
  return relPath
}

function readLock(lockPath) {
  if (!existsSync(lockPath)) return { upstreamCommit: 'unknown', items: {} }
  return JSON.parse(readFileSync(lockPath, 'utf8'))
}

// Older deltas stripped the item-level recipe fields but retained the file-level patch hash.
// Such entries still belong to the integration and must never be overwritten by a plain sync.
function isIntegrated(item) {
  return item?.integration !== undefined || item?.plan !== undefined ||
    Object.values(item?.files ?? {}).some(file => file.patch !== undefined)
}

function rejectIntegrated(owner) {
  throw new Error(`Cannot replace integrated items (${owner}). Replay pnpm run ui:sync -- --integration material-library instead.`)
}

/** Sync `itemName` and its dependency closure. Returns the absolute destination paths written. */
export function syncRegistryItem(itemName, { registryRoot = resolveRegistryRoot(), rootDir = ROOT_DIR } = {}) {
  const items = loadRegistryCatalog(registryRoot)
  const item = items.find(entry => entry.name === itemName)
  if (!item) {
    throw new Error(`Registry item "${itemName}" not found in Agent-UI registry.json`)
  }
  if (!Array.isArray(item.files) || item.files.length === 0) {
    throw new Error(`Registry item "${itemName}" is a theme/token entry without source files`)
  }

  const closure = collectClosure(itemName, items)
  const destRoot = join(rootDir, SYNC_DEST_DIR)
  const planned = []
  for (const entry of closure) {
    for (const fileSpec of entry.files ?? []) {
      const relPath = registryRelPath(fileSpec, entry.name)
      const absSrc = join(registryRoot, relPath)
      if (!existsSync(absSrc)) {
        throw new Error(`Missing source file in Agent-UI registry: ${absSrc}`)
      }
      planned.push({
        item: entry.name,
        relPath,
        // Canonical text must match the LF blobs Git stores, even for a CRLF checkout.
        source: readFileSync(absSrc, 'utf8').replace(/\r\n/g, '\n'),
        dest: join(destRoot, relPath.slice('registry/'.length)),
      })
    }
  }

  const plannedDests = new Set(planned.map(file => file.dest))
  const exists = path => plannedDests.has(path) || existsSync(path)
  const lock = readLock(join(rootDir, SYNC_LOCK_FILE))
  const names = new Set(closure.map(entry => entry.name))
  const paths = new Set(planned.map(file => file.relPath))
  for (const [owner, item] of Object.entries(lock.items ?? {})) {
    if (isIntegrated(item) && (names.has(owner) || Object.keys(item.files).some(path => paths.has(path)))) rejectIntegrated(owner)
  }
  const lockItems = { ...(lock.items ?? {}) }
  for (const entry of closure) lockItems[entry.name] = { files: {} }

  const written = []
  for (const file of planned) {
    const rewritten = rewriteRegistryImports(file.source, { fromFile: file.dest, destRoot, exists })
    const output = applyUiRightsReview(rewriteRegistryStrictTs(rewritten, file.relPath), file.relPath)
    mkdirSync(dirname(file.dest), { recursive: true })
    writeFileSync(file.dest, output, 'utf8')
    written.push(file.dest)
    lockItems[file.item].files[file.relPath] = { sha256: sha256(file.source), synced: sha256(output) }
  }

  const nextLock = {
    upstreamCommit: readUpstreamCommit(registryRoot),
    items: sortKeys(
      Object.fromEntries(
        Object.entries(lockItems).map(([name, value]) => [name, { ...value, files: sortKeys(value.files ?? {}) }]),
      ),
    ),
    ...(lock.globals ? { globals: lock.globals } : {}),
    ...(lock.themes ? { themes: lock.themes } : {}),
  }
  writeFileSync(join(rootDir, SYNC_LOCK_FILE), `${JSON.stringify(nextLock, null, 2)}\n`, 'utf8')

  return written
}

const GLOBALS_SECTION_HEADER_RE = /^\/\*\s*=+\s*$/
const GLOBALS_MOTION_MARKER_RE = /^\s*\*\s*5\.\s/

/**
 * Slice the motion section (§5, `轻量微动效关键帧`) out of the Agent-UI preview's `app/globals.css`.
 * The registry's per-item `css` fields only carry the `@keyframes` (and, for the composer, `.fx-mic-bar`), so
 * `.fx-thinking-star` / `.fx-thinking-comet` / `.fx-thinking-shimmer` and the reduced-motion block only exist here.
 */
export function extractAgentUiMotionCss(globalsCss) {
  const lines = globalsCss.split(/\r?\n/)
  const marker = lines.findIndex(line => GLOBALS_MOTION_MARKER_RE.test(line))
  if (marker < 0) {
    throw new Error(`${AGENT_UI_GLOBALS_SOURCE}: motion section "§5 轻量微动效关键帧" not found`)
  }
  let start = marker
  if (start > 0 && GLOBALS_SECTION_HEADER_RE.test(lines[start - 1])) start -= 1
  if (!GLOBALS_SECTION_HEADER_RE.test(lines[start])) {
    throw new Error(`${AGENT_UI_GLOBALS_SOURCE}: motion section does not start with a "/* ===" banner`)
  }
  let end = lines.length
  for (let i = marker + 1; i < lines.length; i += 1) {
    if (GLOBALS_SECTION_HEADER_RE.test(lines[i])) {
      end = i
      break
    }
  }
  const body = lines.slice(start, end).join('\n').trim()
  if (body.length === 0) {
    throw new Error(`${AGENT_UI_GLOBALS_SOURCE}: motion section is empty`)
  }
  return `${body}\n`
}

/** Repository root of the upstream checkout holding `registryRoot`, or null. */
const checkoutRoots = new Map()
function upstreamCheckoutRoot(registryRoot) {
  const realRoot = existsSync(registryRoot) ? realpathSync(registryRoot) : resolve(registryRoot)
  const cached = checkoutRoots.get(realRoot)
  if (cached !== undefined) return cached
  for (const candidate of [dirname(realRoot), dirname(dirname(realRoot))]) {
    if (!existsSync(candidate)) continue
    // A checkout root always carries `.git` (a directory, or a file for worktrees/submodules).
    // Probing only candidates that look like repositories avoids a git process per call.
    if (!existsSync(join(candidate, '.git'))) continue
    const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: candidate, encoding: 'utf8' })
    const resolved = top.status === 0 ? top.stdout.trim() : ''
    if (resolved.length === 0 || realpathSync(resolved) !== realpathSync(candidate)) continue
    checkoutRoots.set(realRoot, candidate)
    return candidate
  }
  return null
}

function readGitText(checkout, revision, repoRelPath) {
  if (checkout === null || revision === undefined || revision === 'unknown') return null
  const shown = spawnSync('git', ['show', `${revision}:${repoRelPath}`], {
    cwd: checkout,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  return shown.status === 0 ? shown.stdout : null
}

function gitOutput(checkout, args) {
  const result = spawnSync('git', args, { cwd: checkout, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`Agent-UI git ${args.join(' ')} failed: ${result.error ?? result.stderr.trim()}`)
  }
  return result.stdout
}

/**
 * Apply a pinned upstream source delta to the current locked downstream files. Both snapshots are
 * read from Git, and import rewriting uses each snapshot's paths before merging. Plan the entire
 * operation first so a merge conflict cannot leave some files updated and the lock stale.
 */
export function syncRegistryDelta(itemName, { base, target, registryRoot = resolveRegistryRoot(), rootDir = ROOT_DIR } = {}) {
  if (![base, target].every(revision => typeof revision === 'string' && /^[0-9a-f]{40}$/.test(revision))) {
    throw new Error('3-way registry sync requires --base and --target as full upstream commit IDs')
  }
  const checkout = upstreamCheckoutRoot(registryRoot)
  if (checkout === null) throw new Error('3-way registry sync requires an Agent-UI Git checkout')
  const prefix = `${toPosix(relative(checkout, realpathSync(registryRoot)))}/`
  const snapshot = revision => {
    const files = new Set(gitOutput(checkout, ['ls-tree', '-r', '--name-only', '-z', `${revision}^{commit}`, '--', prefix])
      .split('\0').filter(Boolean).map(path => path.slice(prefix.length)))
    const read = path => gitOutput(checkout, ['show', `${revision}:${prefix}${path}`])
    const items = JSON.parse(read('registry.json')).items ?? []
    const byPath = new Map()
    if (items.some(entry => entry.name === itemName)) {
      for (const entry of collectClosure(itemName, items)) {
        for (const spec of entry.files ?? []) {
          const path = registryRelPath(spec, entry.name)
          if (!files.has(path)) throw new Error(`Missing source file in Agent-UI registry at ${revision}: ${path}`)
          if (!byPath.has(path)) byPath.set(path, [])
          byPath.get(path).push(entry.name)
        }
      }
    }
    return { files, read, byPath }
  }
  const before = snapshot(base)
  const after = snapshot(target)
  if (after.byPath.size === 0) throw new Error(`Registry item "${itemName}" has no source closure at ${target}`)
  const changed = new Set(gitOutput(checkout, ['diff', '--name-only', '--no-renames', '-z', base, target, '--', `${prefix}registry/`])
    .split('\0').filter(Boolean).map(path => path.slice(prefix.length)))

  const lockPath = join(rootDir, SYNC_LOCK_FILE)
  const lockErrors = checkUiSyncLock(rootDir)
  if (lockErrors.length > 0) throw new Error(`3-way registry sync requires a valid downstream lock:\n${lockErrors.join('\n')}`)
  const lock = readLock(lockPath)
  const lockItems = Object.assign(Object.create(null), lock.items)
  const destRoot = join(rootDir, SYNC_DEST_DIR)
  const destFor = path => join(destRoot, path.slice('registry/'.length))
  const read = (snapshot, path) => snapshot.files.has(path) ? snapshot.read(path) : null
  const normalize = text => text?.replaceAll('\r\n', '\n') ?? null
  const rewrite = (source, dest, snapshot) => {
    if (source === null) return null
    const rewritten = rewriteRegistryImports(normalize(source), {
      fromFile: dest,
      destRoot,
      exists: path => snapshot.files.has(`registry/${toPosix(relative(destRoot, path))}`),
    })
    return rewriteRegistryStrictTs(rewritten, `registry/${toPosix(relative(destRoot, dest))}`)
  }
  const plan = []
  const touched = new Set()
  const paths = [...new Set([...before.byPath.keys(), ...after.byPath.keys()])].sort()
  for (const path of paths) {
    const dest = destFor(path)
    const destExists = existsSync(dest)
    // Dependencies leaving the closure may be shared with other downstream consumers. Only remove
    // an upstream-deleted file; don't delete one that simply isn't needed by this item anymore.
    const removed = before.byPath.has(path) && !after.files.has(path)
    const addedDependency = after.byPath.has(path) && !before.byPath.has(path) && !destExists
    if (!removed && !addedDependency && (!after.byPath.has(path) || !changed.has(path))) continue

    const owners = new Set(after.byPath.get(path))
    // A path may have additional owners outside this item's closure. Update their hashes together
    // or fail before writing if the change would remove their source or supersede a pinned patch.
    let locked = false
    for (const [owner, item] of Object.entries(lockItems)) {
      if (!Object.hasOwn(item.files, path)) continue
      locked = true
      if (removed && !before.byPath.get(path).includes(owner)) {
        throw new Error(`Cannot delete ${path}: still owned by ${owner} outside the selected closure`)
      }
      owners.add(owner)
    }
    if (destExists && !locked) throw new Error(`Refusing to overwrite unlocked registry file: ${path}`)
    for (const owner of owners) if (isIntegrated(lockItems[owner])) rejectIntegrated(owner)

    const current = destExists ? readFileSync(dest, 'utf8') : null
    const baseSource = addedDependency ? null : read(before, path)
    const targetSource = read(after, path)
    const output = mergeThreeWay({
      base: rewrite(baseSource, dest, before),
      current: normalize(current),
      target: rewrite(targetSource, dest, after),
      label: path,
    })
    // Retain both bytes and provenance on replay, including a merge that only changed line endings.
    if (output === normalize(current)) continue
    for (const owner of owners) {
      const files = (lockItems[owner] ??= { files: {} }).files
      touched.add(owner)
      if (output === null) {
        delete files[path]
      } else {
        files[path] = { ...files[path], sha256: sha256(targetSource), synced: sha256(output), upstreamBase: base, upstreamCommit: target }
      }
    }
    plan.push({ dest, result: output })
  }

  // Globals, themes and unrelated items still use the old baseline. A delta is not a full upgrade.
  if (!plan.length) return []
  // Defer removing empty owners until all paths are planned: a rename may sort after its deletion.
  for (const owner of touched) {
    const item = lockItems[owner]
    if (Object.keys(item.files).length === 0) delete lockItems[owner]
    else item.files = sortKeys(item.files)
  }
  const nextLock = { ...lock, items: sortKeys(lockItems) }
  for (const { dest, result } of plan) {
    if (result === null) {
      rmSync(dest)
    } else {
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, result, 'utf8')
    }
  }
  const lockText = `${JSON.stringify(nextLock, null, 2)}\n`
  if (!existsSync(lockPath) || lockText !== readFileSync(lockPath, 'utf8')) {
    mkdirSync(dirname(lockPath), { recursive: true })
    writeFileSync(lockPath, lockText, 'utf8')
  }
  return plan.map(({ dest }) => dest)
}

function mergeThreeWay({ base, current, target, label }) {
  if (current === base || current === target) return target
  if (base === null || current === null || target === null) {
    throw new Error(`3-way registry sync conflict in ${label} (add/add or modify/delete)`)
  }
  const temp = mkdtempSync(join(tmpdir(), 'werden-ui-sync-'))
  try {
    const files = Object.entries({ current, base, target }).map(([name, text]) => {
      const path = join(temp, name)
      writeFileSync(path, text, 'utf8')
      return path
    })
    const merged = spawnSync('git', ['merge-file', '-p', ...files], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    if (merged.status !== 0) {
      throw new Error(`3-way registry sync conflict in ${label}`, { cause: merged.error ?? merged.stderr })
    }
    return merged.stdout
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

/**
 * Read a file from an exact upstream revision when possible. The working tree fallback is intentional for
 * ordinary opt-in syncs, but 3-way mode always requires both explicit revisions to be present in git.
 */
function readUpstreamText(registryRoot, fileSpec, revision) {
  const checkout = upstreamCheckoutRoot(registryRoot)
  const absolute = join(registryRoot, fileSpec)
  if (checkout !== null) {
    const repoRelPath = toPosix(relative(checkout, join(realpathSync(registryRoot), fileSpec)))
    const source = readGitText(checkout, revision, repoRelPath)
    if (source !== null) return { source, revision }
  }
  if (!existsSync(absolute)) {
    throw new Error(`Agent-UI ${fileSpec} not found at ${absolute}`)
  }
  return { source: readFileSync(absolute, 'utf8'), revision: 'working-tree' }
}

/** `app/globals.css` at the locked upstream commit, otherwise the working tree copy. */
function readAgentUiGlobals(registryRoot, revision) {
  return readUpstreamText(registryRoot, AGENT_UI_GLOBALS_SOURCE, revision)
}

/**
 * Sync the preview page's motion section into `src/client/registry/styles/agent-ui-motion.css`.
 * The locked upstream commit wins when the checkout still has it, so a dirty working copy cannot leak in.
 */
export function syncAgentUiGlobals({ registryRoot = resolveRegistryRoot(), rootDir = ROOT_DIR } = {}) {
  const lockPath = join(rootDir, SYNC_LOCK_FILE)
  const lock = readLock(lockPath)
  const { source, revision } = readAgentUiGlobals(registryRoot, lock.upstreamCommit)
  const body = extractAgentUiMotionCss(source)
  const header = [
    `/* Synced from Agent-UI registry-web/${AGENT_UI_GLOBALS_SOURCE} §5 (${revision}).`,
    '   Generated by scripts/sync-shadcn-ui.mjs — do not edit by hand; re-run `pnpm run ui:sync -- --globals`. */',
    '',
  ].join('\n')
  const output = `${header}${body}`
  const dest = join(rootDir, AGENT_UI_MOTION_DEST)
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, output, 'utf8')

  const nextLock = {
    upstreamCommit: lock.upstreamCommit ?? readUpstreamCommit(registryRoot),
    items: sortKeys(
      Object.fromEntries(
        Object.entries(lock.items ?? {}).map(([name, value]) => [name, { ...value, files: sortKeys(value.files ?? {}) }]),
      ),
    ),
    globals: {
      source: AGENT_UI_GLOBALS_SOURCE,
      revision,
      sha256: sha256(source),
      synced: sha256(output),
    },
    ...(lock.themes ? { themes: lock.themes } : {}),
  }
  writeFileSync(lockPath, `${JSON.stringify(nextLock, null, 2)}\n`, 'utf8')
  return dest
}

const AGENT_UI_THEME_MAPPING_MARKER_RE = /^\s*\*\s*1\.\s/

/**
 * The preview's `@theme inline` mapping (§1): it is what turns `--background` into the `bg-background`
 * utility and `--radius` into the `rounded-lg` scale. Generated wholesale so the mapping cannot drift.
 */
export function extractAgentUiThemeMappingCss(globalsCss) {
  const lines = globalsCss.split(/\r?\n/)
  const marker = lines.findIndex(line => AGENT_UI_THEME_MAPPING_MARKER_RE.test(line))
  if (marker < 0) {
    throw new Error(`${AGENT_UI_GLOBALS_SOURCE}: theme mapping section "§1" not found`)
  }
  let start = marker
  if (start > 0 && GLOBALS_SECTION_HEADER_RE.test(lines[start - 1])) start -= 1
  if (!GLOBALS_SECTION_HEADER_RE.test(lines[start])) {
    throw new Error(`${AGENT_UI_GLOBALS_SOURCE}: theme mapping section does not start with a "/* ===" banner`)
  }
  let end = lines.length
  for (let i = marker + 1; i < lines.length; i += 1) {
    if (GLOBALS_SECTION_HEADER_RE.test(lines[i])) {
      end = i
      break
    }
  }
  const body = lines.slice(start, end).join('\n').trim()
  if (!body.includes('@theme inline')) {
    throw new Error(`${AGENT_UI_GLOBALS_SOURCE}: theme mapping section has no "@theme inline" block`)
  }
  return `${body}\n`
}

/**
 * The `registry:theme` items as `{ name, theme, light, dark }`, studio first because it also supplies the
 * bare `[data-werden-ui]` values. This is the same data the preview's §3 skin matrix is generated from.
 */
export function collectAgentUiThemes(registryJsonText) {
  let parsed
  try {
    parsed = JSON.parse(registryJsonText)
  } catch (err) {
    throw new Error(`Agent-UI registry.json is not valid JSON (${err instanceof Error ? err.message : String(err)})`)
  }
  const items = Array.isArray(parsed.items) ? parsed.items : []
  const skins = items
    .filter(item => item?.type === 'registry:theme' && typeof item?.name === 'string' && item.name.startsWith('theme-'))
    .map(item => ({
      name: item.name.slice('theme-'.length),
      theme: item.cssVars?.theme ?? {},
      light: item.cssVars?.light ?? {},
      dark: item.cssVars?.dark ?? {},
    }))
  if (skins.length === 0) {
    throw new Error('Agent-UI registry.json has no "registry:theme" items')
  }
  const rank = skin => {
    const index = THEME_SKIN_ORDER.indexOf(skin.name)
    return index < 0 ? THEME_SKIN_ORDER.length : index
  }
  return skins.sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

function cssRule(selectors, declarations) {
  const lines = [`${selectors.join(',\n')} {`]
  for (const [prop, value] of declarations) {
    lines.push(`  --${prop}: ${value};`)
  }
  lines.push('}')
  return lines.join('\n')
}

/**
 * `agent-ui-themes.css`: the preview's `@theme inline` mapping plus every skin palette, with the preview's
 * `:root` / `[data-theme]` / `.dark` selectors rewritten to the scope (the scope element carries `data-theme`
 * and `class="dark"` itself, so the skin selectors are compound rather than descendant).
 */
export function buildAgentUiThemeCss(globalsCss, registryJsonText, revision = 'unknown') {
  const mapping = extractAgentUiThemeMappingCss(globalsCss)
  const skins = collectAgentUiThemes(registryJsonText)
  const defaultSkin = THEME_SKIN_ORDER[0]
  const rules = skins.map(skin => {
    const named = `[data-werden-ui][data-theme="${skin.name}"]`
    const isDefault = skin.name === defaultSkin
    return [
      cssRule(
        isDefault ? ['[data-werden-ui]', named] : [named],
        [...Object.entries(skin.theme), ...Object.entries(skin.light)],
      ),
      cssRule(isDefault ? ['[data-werden-ui].dark', `${named}.dark`] : [`${named}.dark`], Object.entries(skin.dark)),
    ].join('\n')
  })
  return [
    `/* Synced from Agent-UI registry-web/${AGENT_UI_GLOBALS_SOURCE} §1 and registry.json registry:theme items (${revision}).`,
    '   Generated by scripts/sync-shadcn-ui.mjs — do not edit by hand; re-run `pnpm run ui:sync -- --themes`. */',
    '',
    mapping.trimEnd(),
    '',
    rules.join('\n\n'),
    '',
  ].join('\n')
}

function tsRecordLiteral(vars) {
  return Object.entries(vars)
    .map(([key, value]) => `      ${JSON.stringify(key)}: ${JSON.stringify(String(value))},`)
    .join('\n')
}

/** The palettes as a typed module, so `buildScopedThemeCss` does not keep a hand-copied second table. */
export function buildAgentUiThemeVarsModule(registryJsonText, revision = 'unknown') {
  const skins = collectAgentUiThemes(registryJsonText)
  const entries = skins.map(skin =>
    [
      `  ${JSON.stringify(skin.name)}: {`,
      '    theme: {',
      tsRecordLiteral(skin.theme),
      '    },',
      '    light: {',
      tsRecordLiteral(skin.light),
      '    },',
      '    dark: {',
      tsRecordLiteral(skin.dark),
      '    },',
      '  },',
    ].join('\n'),
  )
  return [
    `// Generated by scripts/sync-shadcn-ui.mjs from Agent-UI registry.json registry:theme items (${revision}).`,
    '// Do not edit by hand; re-run `pnpm run ui:sync -- --themes`.',
    '',
    'export interface AgentUiCssVars {',
    '  readonly theme: Readonly<Record<string, string>>',
    '  readonly light: Readonly<Record<string, string>>',
    '  readonly dark: Readonly<Record<string, string>>',
    '}',
    '',
    'export const AGENT_UI_CSS_VARS = {',
    entries.join('\n'),
    '} as const satisfies Record<string, AgentUiCssVars>',
    '',
    'export type AgentUiSkin = keyof typeof AGENT_UI_CSS_VARS',
    '',
  ].join('\n')
}

/**
 * Sync the `@theme inline` mapping and the skin palettes into `registry/styles/agent-ui-themes.css` and the
 * typed module `src/client/theme-vars.generated.ts`. Both are read at the locked upstream commit when it is
 * still available, so a dirty working copy cannot leak in.
 */
export function syncAgentUiThemes({ registryRoot = resolveRegistryRoot(), rootDir = ROOT_DIR } = {}) {
  const lockPath = join(rootDir, SYNC_LOCK_FILE)
  const lock = readLock(lockPath)
  const revision = lock.upstreamCommit ?? 'unknown'
  const globals = readAgentUiGlobals(registryRoot, revision)
  const registry = readUpstreamText(registryRoot, 'registry.json', revision)
  const css = buildAgentUiThemeCss(globals.source, registry.source, registry.revision)
  const ts = buildAgentUiThemeVarsModule(registry.source, registry.revision)

  const cssDest = join(rootDir, AGENT_UI_THEMES_DEST)
  const tsDest = join(rootDir, UI_KIT_THEME_VARS_REL)
  for (const dest of [cssDest, tsDest]) mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(cssDest, css, 'utf8')
  writeFileSync(tsDest, ts, 'utf8')

  const nextLock = {
    upstreamCommit: lock.upstreamCommit ?? readUpstreamCommit(registryRoot),
    items: sortKeys(
      Object.fromEntries(
        Object.entries(lock.items ?? {}).map(([name, value]) => [name, { ...value, files: sortKeys(value.files ?? {}) }]),
      ),
    ),
    ...(lock.globals ? { globals: lock.globals } : {}),
    themes: {
      source: 'registry.json',
      revision: registry.revision,
      css: sha256(css),
      ts: sha256(ts),
    },
  }
  writeFileSync(lockPath, `${JSON.stringify(nextLock, null, 2)}\n`, 'utf8')
  return [cssDest, tsDest]
}

/**
 * Compare every synced file on disk with the hash recorded at sync time. Works offline: no upstream checkout
 * needed. A missing lock file means nothing has been synced yet and is not an error.
 */
export function checkUiSyncLock(rootDir = ROOT_DIR) {
  const lockPath = join(rootDir, SYNC_LOCK_FILE)
  if (!existsSync(lockPath)) return []

  let lock
  try {
    lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  } catch (err) {
    return [`${SYNC_LOCK_FILE}: invalid JSON (${err instanceof Error ? err.message : String(err)})`]
  }

  const errors = []
  const destRoot = join(rootDir, SYNC_DEST_DIR)
  for (const [itemName, entry] of Object.entries(lock.items ?? {})) {
    if (isIntegrated(entry)) checkIntegration(rootDir, itemName, entry, errors)
    for (const [relPath, hashes] of Object.entries(entry.files ?? {})) {
      const dest = join(destRoot, relPath.slice('registry/'.length))
      const shown = `${SYNC_DEST_DIR}/${relPath.slice('registry/'.length)}`
      if (!existsSync(dest)) {
        errors.push(`${shown}: synced file of "${itemName}" is missing (re-run pnpm run ui:sync -- --item ${itemName})`)
        continue
      }
      if (sha256(readFileSync(dest, 'utf8')) !== hashes.synced) {
        errors.push(
          `${shown}: differs from the hash in ${SYNC_LOCK_FILE} (hand edit? re-run pnpm run ui:sync -- --item ${itemName})`,
        )
      }
    }
  }

  if (lock.globals !== undefined) {
    const dest = join(rootDir, AGENT_UI_MOTION_DEST)
    if (!existsSync(dest)) {
      errors.push(`${AGENT_UI_MOTION_DEST}: synced motion styles are missing (re-run pnpm run ui:sync -- --globals)`)
    } else if (sha256(readFileSync(dest, 'utf8')) !== lock.globals.synced) {
      errors.push(
        `${AGENT_UI_MOTION_DEST}: differs from the hash in ${SYNC_LOCK_FILE} (hand edit? re-run pnpm run ui:sync -- --globals)`,
      )
    }
  }
  if (lock.themes !== undefined) {
    const targets = [
      [AGENT_UI_THEMES_DEST, lock.themes.css],
      [UI_KIT_THEME_VARS_REL, lock.themes.ts],
    ]
    for (const [relPath, expected] of targets) {
      const dest = join(rootDir, relPath)
      if (!existsSync(dest)) {
        errors.push(`${relPath}: synced theme file is missing (re-run pnpm run ui:sync -- --themes)`)
      } else if (sha256(readFileSync(dest, 'utf8')) !== expected) {
        errors.push(
          `${relPath}: differs from the hash in ${SYNC_LOCK_FILE} (hand edit? re-run pnpm run ui:sync -- --themes)`,
        )
      }
    }
  }
  return errors
}

const MATERIAL_INTEGRATION = 'material-library'
const integrationDir = root => join(root, 'scripts/ui-integrations', MATERIAL_INTEGRATION)

/** Verify the recipe even for legacy patch-only locks. Only an explicit replay can restore provenance. */
function checkIntegration(rootDir, name, entry, errors) {
  const recipe = integrationDir(rootDir)
  const path = join(recipe, 'plan.json')
  const legacy = entry.integration === undefined && entry.plan === undefined && entry.revision === undefined
  const source = existsSync(path) ? readFileSync(path, 'utf8') : null
  if (!source || (!legacy && (entry.integration !== MATERIAL_INTEGRATION || sha256(source) !== entry.plan))) {
    errors.push(`${name}: integration plan differs from lock`)
    return
  }
  let plan
  try {
    plan = JSON.parse(source)
  } catch (error) {
    errors.push(`${name}: invalid integration plan (${error.message})`)
    return
  }
  const files = Object.values(entry.files ?? {})
  if (!/^[a-f0-9]{40}$/.test(plan?.revision) || (!legacy && plan.revision !== entry.revision) ||
      !Object.hasOwn(plan.items ?? {}, name) || files.length !== 1) {
    errors.push(`${name}: integration plan differs from lock`)
    return
  }
  const patch = plan.items[name]
  if (patch === null && files[0].patch === undefined) return
  if (typeof patch !== 'string' || !/^[\w.-]+\.patch$/.test(patch) ||
      !existsSync(join(recipe, patch)) || sha256(readFileSync(join(recipe, patch))) !== files[0].patch) {
    errors.push(`${name}: integration patch differs from lock`)
  }
}

/** Project only the explicitly selected items. Other closure members are provided by the locked downstream kit. */
export function syncMaterialIntegration({ registryRoot = resolveRegistryRoot(), rootDir = ROOT_DIR } = {}) {
  const recipe = integrationDir(rootDir)
  const planText = readFileSync(join(recipe, 'plan.json'), 'utf8')
  const plan = JSON.parse(planText)
  if (!/^[a-f0-9]{40}$/.test(plan.revision)) throw new Error('Integration requires a full upstream commit')
  const readPinned = path => {
    const blob = readUpstreamText(registryRoot, path, plan.revision)
    if (blob.revision !== plan.revision) throw new Error(`Missing upstream blob ${plan.revision}:${path}`)
    return blob.source
  }
  const { items } = JSON.parse(readPinned('registry.json'))
  const destRoot = join(rootDir, SYNC_DEST_DIR)
  const lockPath = join(rootDir, SYNC_LOCK_FILE)
  const lock = readLock(lockPath)
  const outputs = []
  for (const [name, patch] of Object.entries(plan.items)) {
    const closure = collectClosure(name, items)
    for (const dep of closure) {
      if (!Object.hasOwn(plan.items, dep.name) && !lock.items[dep.name]) throw new Error(`Missing downstream dependency ${dep.name} for ${name}`)
    }
    const entry = closure.find(item => item.name === name)
    if (entry.files?.length !== 1) throw new Error(`Expected one integrated source for ${name}`)
    const path = registryRelPath(entry.files[0], name)
    if (Object.keys(lock.items[name]?.files ?? {}).some(other => other !== path)) {
      throw new Error(`Cannot replay ${name}: a different source is already locked`)
    }
    if (patch !== null && (typeof patch !== 'string' || !/^[\w.-]+\.patch$/.test(patch))) {
      throw new Error(`Invalid integration patch name for ${name}`)
    }
    outputs.push({ name, path, patch, dest: join(destRoot, path.slice('registry/'.length)), source: readPinned(path) })
  }
  const planned = new Set(outputs.map(file => file.dest))
  // Stage all rewrites and apply each compatibility diff in an isolated directory. A stale hunk fails before any output is written.
  for (const file of outputs) {
    const exists = path => planned.has(path) || existsSync(path)
    let text = rewriteRegistryImports(file.source, { fromFile: file.dest, destRoot, exists })
    const hashes = { sha256: sha256(file.source) }
    if (file.patch) {
      const patch = readFileSync(join(recipe, file.patch), 'utf8')
      const temp = mkdtempSync(join(tmpdir(), 'werden-integration-'))
      try {
        const staged = join(temp, basename(file.dest))
        writeFileSync(staged, text)
        const applied = spawnSync('git', ['-c', 'core.autocrlf=false', 'apply', '--no-index', '--whitespace=nowarn', '-p1', '-'], { cwd: temp, input: patch, encoding: 'utf8' })
        if (applied.status !== 0) throw new Error(`${file.patch}: ${applied.error?.message ?? applied.stderr}`)
        text = readFileSync(staged, 'utf8')
      } finally {
        rmSync(temp, { recursive: true, force: true })
      }
      hashes.patch = sha256(patch)
    }
    file.output = text
    const synced = sha256(text)
    for (const [owner, item] of Object.entries(lock.items)) {
      const existing = item.files?.[file.path]
      if (!existing) continue
      if ((owner !== file.name && existing.synced !== synced) || existing.upstreamCommit || existing.upstreamBase) {
        throw new Error(`Cannot replay ${file.name}: ${file.path} has a separate lock owned by ${owner}`)
      }
    }
    lock.items[file.name] = { integration: MATERIAL_INTEGRATION, revision: plan.revision, plan: sha256(planText), files: { [file.path]: { ...hashes, synced } } }
  }
  for (const file of outputs) {
    if (existsSync(file.dest) && readFileSync(file.dest, 'utf8') === file.output) continue
    mkdirSync(dirname(file.dest), { recursive: true })
    writeFileSync(file.dest, file.output)
  }
  lock.items = sortKeys(lock.items)
  const lockText = `${JSON.stringify(lock, null, 2)}\n`
  if (!existsSync(lockPath) || readFileSync(lockPath, 'utf8') !== lockText) writeFileSync(lockPath, lockText)
  return outputs.map(file => file.dest)
}

function main() {
  const args = process.argv.slice(2).filter(a => a !== '--')
  const rootIdx = args.indexOf('--root')
  const rootDir = rootIdx >= 0 && args[rootIdx + 1] ? resolve(args[rootIdx + 1]) : ROOT_DIR

  if (args.includes('--check')) {
    const errors = checkUiSyncLock(rootDir)
    if (errors.length > 0) {
      for (const error of errors) console.error(error)
      process.exitCode = 1
    } else {
      console.log(existsSync(join(rootDir, SYNC_LOCK_FILE)) ? 'ui-sync lock matches synced files.' : 'ui-sync lock absent; nothing synced yet.')
    }
    return
  }

  const registryRoot = resolveRegistryRoot()
  if (args.includes('--integration')) {
    if (args[args.indexOf('--integration') + 1] !== MATERIAL_INTEGRATION) throw new Error('Unknown UI integration')
    const written = syncMaterialIntegration({ registryRoot, rootDir })
    console.log(`Synced ${written.length} pinned material-library files into ${SYNC_DEST_DIR}/`)
    return
  }
  if (args.includes('--globals')) {
    const written = syncAgentUiGlobals({ registryRoot, rootDir })
    console.log(`Synced Agent-UI globals motion section into ${written}`)
    return
  }
  if (args.includes('--themes')) {
    for (const written of syncAgentUiThemes({ registryRoot, rootDir })) {
      console.log(`Synced Agent-UI theme tokens into ${written}`)
    }
    return
  }
  if (args.includes('--list') || args.length === 0) {
    const items = loadRegistryCatalog(registryRoot)
    const byType = new Map()
    for (const item of items) {
      byType.set(item.type, (byType.get(item.type) ?? 0) + 1)
    }
    console.log(`Connected to Agent-UI registry: ${registryRoot}`)
    console.log(`Total registered items: ${items.length}`)
    for (const [type, count] of byType.entries()) {
      console.log(`  - ${type}: ${count}`)
    }
    return
  }

  const idx = args.indexOf('--item')
  const itemName = idx >= 0 ? args[idx + 1] : args[0]
  if (!itemName) {
    throw new Error('--item requires a registry item name')
  }
  const baseIdx = args.indexOf('--base')
  const targetIdx = args.indexOf('--target')
  if (baseIdx >= 0 || targetIdx >= 0) {
    const base = baseIdx >= 0 ? args[baseIdx + 1] : undefined
    const target = targetIdx >= 0 ? args[targetIdx + 1] : undefined
    const written = syncRegistryDelta(itemName, { base, target, registryRoot, rootDir })
    console.log(`Applied upstream delta for "${itemName}" (${written.length} affected file(s), ${base} -> ${target}); global baseline unchanged.`)
    return
  }
  const written = syncRegistryItem(itemName, { registryRoot, rootDir })
  console.log(`Synced "${itemName}" (${written.length} file(s) in its closure) into ${SYNC_DEST_DIR}/`)
  console.log(`Synced Agent-UI globals motion section into ${syncAgentUiGlobals({ registryRoot, rootDir })}`)
  for (const file of syncAgentUiThemes({ registryRoot, rootDir })) {
    console.log(`Synced Agent-UI theme tokens into ${file}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main()
}
