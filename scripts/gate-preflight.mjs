/**
 * Zero-dependency gate preflight (fail-fast before `pnpm run gate` loads the
 * heavy gate toolchain or starts any phase).
 *
 * Why zero-dependency? `scripts/dsh-gate.mjs` imports third-party packages
 * (js-yaml, postcss, semver, ...) at module load. If node_modules is missing or
 * still being linked, Node would crash with an opaque ERR_MODULE_NOT_FOUND
 * before any gate check can explain what is wrong. This script only uses Node
 * built-ins (plus package.json files) so it can always report:
 *   1. the current Node.js version does not satisfy root package.json engines.node;
 *   2. pnpm is missing from PATH;
 *   3. TZ is not UTC (forum date assertions otherwise drift by one day);
 *   4. node_modules is absent/incomplete (pnpm install not finished);
 *   5. a workspace package (public or private, e.g. @werden-science/dsh-forum)
 *      version drifted from root.
 *
 * Usage:
 *   node scripts/gate-preflight.mjs [--root DIR] [--json]
 *   pnpm run gate  (package.json runs this script before scripts/dsh-gate.mjs)
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const DEFAULT_ROOT = resolve(import.meta.dirname, '..')
const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/
const COMPARATOR_RE = /^(\^|~|>=|<=|>|<|=)?v?(\d+)(?:\.(\d+|x|X|\*))?(?:\.(\d+|x|X|\*))?(?:-([0-9A-Za-z.-]+))?$/

/** Root toolchain entries the gate itself relies on; checked even if root deps change. */
export const REQUIRED_GATE_TOOLCHAIN = [
  'typescript/bin/tsc',
  'vitest/package.json',
  'tsdown/package.json',
  '@deepseek-ai/cordis/package.json',
  'js-yaml/package.json',
  'postcss/package.json',
  'semver/package.json',
]

function parseNodeVersion(value) {
  const match = VERSION_RE.exec(String(value ?? '').trim())
  if (!match) return null
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
    prerelease: match[4] ?? null,
  }
}

function compareTuples(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] > right[index] ? 1 : -1
  }
  return 0
}

function tupleOf(version) {
  return [version.major, version.minor, version.patch]
}

function makeComparator(token) {
  if (token === '*' || token === 'x' || token === 'X') return { test: () => true }
  const match = COMPARATOR_RE.exec(token)
  if (!match) return null
  if (match[5]) return null // prerelease ranges are deliberately unsupported: fail closed.
  const op = match[1] ?? ''
  const major = Number.parseInt(match[2], 10)
  const minorWildcard = match[3] === undefined || /^[xX*]$/.test(match[3])
  const patchWildcard = match[4] === undefined || /^[xX*]$/.test(match[4])
  const minor = minorWildcard ? null : Number.parseInt(match[3], 10)
  const patch = patchWildcard ? null : Number.parseInt(match[4], 10)
  if (!Number.isSafeInteger(major) || (minor !== null && !Number.isSafeInteger(minor)) || (patch !== null && !Number.isSafeInteger(patch))) {
    return null
  }

  if (op === '^' || op === '~') {
    const lower = [major, minor ?? 0, patch ?? 0]
    let upper
    if (op === '~') {
      upper = minor === null ? [major + 1, 0, 0] : [major, minor + 1, 0]
    } else if (major > 0 || minor === null) {
      upper = [major + 1, 0, 0]
    } else if (minor > 0) {
      upper = [0, minor + 1, 0]
    } else {
      upper = [0, 0, (patch ?? 0) + 1]
    }
    return { test: version => compareTuples(tupleOf(version), lower) >= 0 && compareTuples(tupleOf(version), upper) < 0 }
  }

  // Bare version with wildcards (or "=") means an X-range; full versions mean equality.
  if (op === '' || op === '=') {
    if (minor === null) {
      return { test: version => version.major === major }
    }
    if (patch === null) {
      return { test: version => version.major === major && version.minor === minor }
    }
    const exact = [major, minor, patch]
    return { test: version => compareTuples(tupleOf(version), exact) === 0 }
  }

  const bound = [major, minor ?? 0, patch ?? 0]
  if (op === '>=') return { test: version => compareTuples(tupleOf(version), bound) >= 0 }
  if (op === '>') return { test: version => compareTuples(tupleOf(version), bound) > 0 }
  if (op === '<=') return { test: version => compareTuples(tupleOf(version), bound) <= 0 }
  if (op === '<') return { test: version => compareTuples(tupleOf(version), bound) < 0 }
  return null
}

/**
 * Evaluate a Node version against a semver-style `engines.node` range without
 * external dependencies. Supports `||`, comparator AND lists, `^`, `~`,
 * `>=`, `>`, `<=`, `<`, `=`, full versions, and `x`/`*` wildcards.
 * Returns `{ ok, supported }`; `supported: false` means the range syntax could
 * not be evaluated safely (the caller must fail closed, not pass).
 */
export function evaluateNodeVersion(nodeVersion, nodeRange) {
  const candidate = parseNodeVersion(nodeVersion)
  if (!candidate) return { ok: false, supported: true, reason: `Node version "${String(nodeVersion)}" is not valid SemVer` }
  if (typeof nodeRange !== 'string' || nodeRange.trim().length === 0) {
    return { ok: false, supported: false, reason: 'engines.node is missing' }
  }
  const alternatives = nodeRange.split('||').map(part => part.trim())
  if (alternatives.some(part => part.length === 0)) {
    return { ok: false, supported: false, reason: `engines.node "${nodeRange}" is not a valid range` }
  }
  const parsedAlternatives = []
  for (const alternative of alternatives) {
    const tokens = alternative.split(/\s+/).filter(Boolean)
    const comparators = []
    for (const token of tokens) {
      const comparator = makeComparator(token)
      if (!comparator) return { ok: false, supported: false, reason: `engines.node "${nodeRange}" uses unsupported range syntax "${token}"` }
      comparators.push(comparator)
    }
    parsedAlternatives.push(comparators)
  }
  // Match npm/semver default behavior: prerelease Node builds do not satisfy a
  // release-only range (this repo's engines.node never opts into prereleases).
  if (candidate.prerelease !== null) {
    return { ok: false, supported: true, reason: `pre-release Node.js ${String(nodeVersion)} is not accepted by engines.node "${nodeRange}"` }
  }
  const ok = parsedAlternatives.some(comparators => comparators.every(comparator => comparator.test(candidate)))
  return { ok, supported: true }
}

export function checkNodeRequirement(nodeVersion, nodeRange, { execPath = process.execPath } = {}) {
  const result = evaluateNodeVersion(nodeVersion, nodeRange)
  if (result.ok) return []
  if (!result.supported) {
    return [
      `package.json: engines.node ${typeof nodeRange === 'string' ? `"${nodeRange}"` : '(missing)'} could not be verified (${result.reason}); ` +
        `use a released Node.js runtime that satisfies engines.node and re-run the gate`,
    ]
  }
  return [
    `Node.js ${String(nodeVersion)} does not satisfy package.json engines.node "${String(nodeRange)}" ` +
      `(required: ${String(nodeRange)}). Switch this shell to a compliant Node.js runtime (for example v24.22.3) ` +
      `before running \`pnpm run gate\`; current executable: ${execPath}`,
  ]
}

function readJsonFile(path) {
  try {
    return { value: JSON.parse(readFileSync(path, 'utf8')) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

function listWorkspaceManifests(rootDir) {
  const packagesRoot = join(rootDir, 'packages')
  if (!existsSync(packagesRoot)) return []
  const manifests = []
  for (const group of readdirSync(packagesRoot, { withFileTypes: true })) {
    if (!group.isDirectory() || group.name === 'node_modules' || group.name.startsWith('.')) continue
    const groupDir = join(packagesRoot, group.name)
    for (const pkg of readdirSync(groupDir, { withFileTypes: true })) {
      if (!pkg.isDirectory() || pkg.name === 'node_modules' || pkg.name.startsWith('.')) continue
      const manifestPath = join(groupDir, pkg.name, 'package.json')
      if (!existsSync(manifestPath)) continue
      manifests.push({ dir: `packages/${group.name}/${pkg.name}`, manifestPath })
    }
  }
  return manifests.sort((left, right) => left.dir.localeCompare(right.dir))
}

function summarize(items, limit = 8) {
  if (items.length <= limit) return items.join('; ')
  return `${items.slice(0, limit).join('; ')}; ... and ${items.length - limit} more`
}

function declaredRuntimeDeps(manifest) {
  return [...new Set([...Object.keys(manifest?.dependencies ?? {}), ...Object.keys(manifest?.devDependencies ?? {})])]
}

/**
 * Run all preflight guards. Returns human-readable error strings ([] = ready).
 * Never throws on malformed fixtures; keeps failing closed with clear messages.
 */
export function checkPnpmOnPath({
  spawn = spawnSync,
  env = process.env,
  platform = process.platform,
} = {}) {
  const command = platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  const result = spawn(command, ['--version'], {
    encoding: 'utf8',
    env,
    shell: platform === 'win32',
    windowsHide: true,
  })
  if (result.error || result.status !== 0) {
    return [
      'pnpm is not on PATH. Put Node 24 and pnpm on PATH before `pnpm run gate`; ' +
        'a missing pnpm fails the gate in about a second and wastes the rest of the release window.',
    ]
  }
  return []
}

export function checkTzUtc({
  tz = process.env.TZ,
  timezoneOffsetMinutes = new Date().getTimezoneOffset(),
} = {}) {
  const normalized = String(tz ?? '').trim().toUpperCase()
  if (normalized === 'UTC' || normalized === 'ETC/UTC' || normalized === 'GMT') return []
  if (!normalized && timezoneOffsetMinutes === 0) return []
  return [
    `TZ must be UTC before \`pnpm run gate\` (current TZ=${tz ? JSON.stringify(tz) : '(unset)'}, ` +
      `timezone offset ${timezoneOffsetMinutes} minutes). Forum date assertions fail by one day otherwise. ` +
      'Set TZ=UTC in the same shell that starts the gate.',
  ]
}

export function runGatePreflight(rootDir, {
  nodeVersion = process.version,
  execPath = process.execPath,
  tz = process.env.TZ,
  timezoneOffsetMinutes = new Date().getTimezoneOffset(),
  pnpmCheck = checkPnpmOnPath,
} = {}) {
  const errors = []
  const rootAbs = resolve(rootDir)
  const rootPkgPath = join(rootAbs, 'package.json')
  if (!existsSync(rootPkgPath)) {
    return [`package.json: missing at ${rootPkgPath}; cannot run gate preflight`]
  }
  const rootRead = readJsonFile(rootPkgPath)
  if (rootRead.error) {
    return [`package.json: invalid JSON (${rootRead.error}); cannot run gate preflight`]
  }
  const rootPkg = rootRead.value ?? {}
  const nodeRange = rootPkg.engines?.node
  errors.push(...checkNodeRequirement(nodeVersion, nodeRange, { execPath }))
  errors.push(...checkTzUtc({ tz, timezoneOffsetMinutes }))
  errors.push(...pnpmCheck())

  const rootVersion = rootPkg.version
  if (typeof rootVersion !== 'string' || rootVersion.trim().length === 0) {
    errors.push('package.json: root "version" is missing; every workspace package must stay in lockstep with root')
  }

  const entries = []
  for (const entry of listWorkspaceManifests(rootAbs)) {
    const read = readJsonFile(entry.manifestPath)
    if (read.error) {
      errors.push(`${entry.dir}/package.json: invalid JSON (${read.error})`)
      continue
    }
    const manifest = read.value ?? {}
    entries.push({ ...entry, manifest })
    if (typeof rootVersion === 'string' && rootVersion.trim().length > 0 && manifest.version !== rootVersion) {
      const kind = manifest.private === true ? 'private' : 'public'
      errors.push(
        `${entry.dir}/package.json: ${kind} package ${manifest.name ?? '(unnamed)'} version "${String(manifest.version ?? '')}" ` +
          `must match root version "${rootVersion}" (all workspace packages, including private ones such as ` +
          `@werden-science/dsh-forum, must bump in lockstep; align the manifest or run ` +
          `\`node scripts/release-version.mjs bump --version <next> --write\`)`,
      )
    }
  }

  const nodeModules = join(rootAbs, 'node_modules')
  if (!existsSync(nodeModules) || !statSync(nodeModules).isDirectory()) {
    errors.push(
      'node_modules/: missing — dependencies are not installed. Run `pnpm install --frozen-lockfile` ' +
        'and wait for it to finish before running `pnpm run gate`.',
    )
    return errors
  }

  const modulesYaml = join(nodeModules, '.modules.yaml')
  if (!existsSync(modulesYaml) || statSync(modulesYaml).size === 0) {
    errors.push(
      'node_modules/.modules.yaml: missing or empty — pnpm install has not completed (it may still be running ' +
        'or was interrupted). Run `pnpm install --frozen-lockfile` and wait for it to finish before running `pnpm run gate`.',
    )
  }

  const missingToolchain = REQUIRED_GATE_TOOLCHAIN.filter(rel => !existsSync(join(nodeModules, rel)))
  if (missingToolchain.length > 0) {
    errors.push(
      `node_modules is incomplete: missing required toolchain entries (${summarize(missingToolchain)}). ` +
        'Run `pnpm install --frozen-lockfile` and wait for it to finish before running `pnpm run gate`.',
    )
  }

  const missingRootDeps = declaredRuntimeDeps(rootPkg).filter(dep => !existsSync(join(nodeModules, dep)))
  if (missingRootDeps.length > 0) {
    errors.push(
      `node_modules is incomplete: missing ${missingRootDeps.length} root dependencies (${summarize(missingRootDeps)}). ` +
        'Run `pnpm install --frozen-lockfile` and wait for it to finish before running `pnpm run gate`.',
    )
  }

  const missingWorkspaceDeps = []
  for (const entry of entries) {
    const deps = declaredRuntimeDeps(entry.manifest)
    if (deps.length === 0) continue
    const localNodeModules = join(rootAbs, entry.dir, 'node_modules')
    if (!existsSync(localNodeModules) || !statSync(localNodeModules).isDirectory()) {
      errors.push(
        `${entry.dir}/node_modules: missing while the package declares ${deps.length} dependencies — ` +
          'pnpm install is not complete. Run `pnpm install --frozen-lockfile` and wait for it to finish before running `pnpm run gate`.',
      )
      continue
    }
    for (const dep of deps) {
      if (!existsSync(join(localNodeModules, dep))) missingWorkspaceDeps.push(`${entry.dir}: ${dep}`)
    }
  }
  if (missingWorkspaceDeps.length > 0) {
    errors.push(
      `node_modules is incomplete: missing ${missingWorkspaceDeps.length} workspace dependencies (${summarize(missingWorkspaceDeps)}). ` +
        'Run `pnpm install --frozen-lockfile` and wait for it to finish before running `pnpm run gate`.',
    )
  }

  return errors
}

function parseArgs(argv) {
  const options = { json: false, root: DEFAULT_ROOT }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--json') options.json = true
    else if (arg === '--root') {
      const next = argv[index + 1]
      if (!next || next.startsWith('--')) throw new Error('--root requires a directory')
      options.root = resolve(next)
      index += 1
    } else if (arg.startsWith('--root=')) options.root = resolve(arg.slice('--root='.length))
    else throw new Error(`Unknown argument "${arg}"`)
  }
  return options
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  const errors = runGatePreflight(options.root)
  const ok = errors.length === 0
  if (options.json) {
    console.log(JSON.stringify({ ok, nodeVersion: process.version, nodeExecutable: process.execPath, root: options.root, errors }, null, 2))
  } else if (!ok) {
    console.error('[FAIL] gate preflight — refusing to start the gate:')
    for (const error of errors) console.error(`  - ${error}`)
    console.error('\nAcceptance gates FAILED (preflight). Fix the items above and re-run `pnpm run gate`.')
  } else {
    console.log(
      `[PASS] gate preflight: Node.js ${process.version} satisfies engines.node; ` +
        `pnpm on PATH; TZ=UTC; node_modules ready; workspace manifests lockstep at root ${options.root}.`,
    )
  }
  process.exitCode = ok ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main()
  } catch (error) {
    console.error(`[FAIL] gate preflight: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
