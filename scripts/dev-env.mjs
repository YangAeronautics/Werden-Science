/**
 * Shared, dependency-free helpers for the local web development environment.
 *
 * Used by scripts/dev-run.ps1, scripts/dev-profile.ps1 (via the DSH bundled Node)
 * and by the ecosystem lab doctor. It runs before `pnpm install`, so it must not
 * import any npm dependency.
 *
 * Usage (CLI):
 *   node scripts/dev-env.mjs engines --root <repo>
 *   node scripts/dev-env.mjs check-node --version <v> --root <repo>
 *   node scripts/dev-env.mjs check-dsh --version <v> --root <repo>
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

/** Parse a SemVer string (leading "v" and build metadata are allowed). */
export function parseVersion(raw) {
  const text = String(raw ?? '').trim()
  const match = SEMVER_RE.exec(text)
  if (!match) return null
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
    prerelease: match[4] ? match[4].split('.') : [],
    raw: text,
  }
}

function compareIdentifiers(a, b) {
  const aNum = /^\d+$/.test(a)
  const bNum = /^\d+$/.test(b)
  if (aNum && bNum) return Number(a) - Number(b)
  if (aNum) return -1
  if (bNum) return 1
  return a < b ? -1 : a > b ? 1 : 0
}

/** SemVer precedence comparison (a < b => negative, a == b => 0). */
export function compareVersions(a, b) {
  const left = typeof a === 'string' ? parseVersion(a) : a
  const right = typeof b === 'string' ? parseVersion(b) : b
  if (!left || !right) throw new Error(`Invalid version: ${!left ? a : b}`)
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1
  }
  if (!left.prerelease.length && !right.prerelease.length) return 0
  if (!left.prerelease.length) return 1
  if (!right.prerelease.length) return -1
  const len = Math.max(left.prerelease.length, right.prerelease.length)
  for (let i = 0; i < len; i++) {
    if (left.prerelease[i] === undefined) return -1
    if (right.prerelease[i] === undefined) return 1
    const diff = compareIdentifiers(left.prerelease[i], right.prerelease[i])
    if (diff !== 0) return diff
  }
  return 0
}

function bump(version, kind) {
  if (kind === 'major') return { major: version.major + 1, minor: 0, patch: 0, prerelease: ['0'] }
  if (kind === 'minor') return { major: version.major, minor: version.minor + 1, patch: 0, prerelease: ['0'] }
  return { major: version.major, minor: version.minor, patch: version.patch + 1, prerelease: ['0'] }
}

/**
 * Parse one comparator token. Supports >=, >, <=, <, =, caret (^), tilde (~),
 * exact versions and "*" / "x". Hyphen ranges and includePrerelease flags are
 * intentionally not supported because the repository never uses them.
 */
function parseComparator(token) {
  if (token === '*' || token === 'x' || token === 'X') return { operator: 'any' }
  let operator = '='
  let rest = token
  for (const candidate of ['>=', '<=', '>', '<', '^', '~', '=']) {
    if (token.startsWith(candidate)) {
      operator = candidate
      rest = token.slice(candidate.length)
      break
    }
  }
  const version = parseVersion(rest)
  if (!version) throw new Error(`Unsupported version comparator: ${token}`)
  if (operator === '^') {
    const upper = version.major > 0
      ? { major: version.major + 1, minor: 0, patch: 0, prerelease: ['0'] }
      : version.minor > 0
        ? { major: 0, minor: version.minor + 1, patch: 0, prerelease: ['0'] }
        : bump(version, 'patch').prerelease ? { major: 0, minor: 0, patch: version.patch + 1, prerelease: ['0'] } : null
    return [{ operator: '>=', version }, { operator: '<', version: upper }]
  }
  if (operator === '~') {
    const upper = { major: version.major, minor: version.minor + 1, patch: 0, prerelease: ['0'] }
    return [{ operator: '>=', version }, { operator: '<', version: upper }]
  }
  return [{ operator, version }]
}

function comparatorMatches(version, comparator) {
  if (comparator.operator === 'any') return true
  const cmp = compareVersions(version, comparator.version)
  switch (comparator.operator) {
    case '>=': return cmp >= 0
    case '>': return cmp > 0
    case '<=': return cmp <= 0
    case '<': return cmp < 0
    case '=': return cmp === 0
    default: throw new Error(`Unknown comparator operator: ${comparator.operator}`)
  }
}

function parseRangeSet(text) {
  const comparators = []
  for (const token of text.trim().split(/\s+/).filter(Boolean)) {
    for (const comparator of parseComparator(token)) comparators.push(comparator)
  }
  return comparators
}

/**
 * Check whether a SemVer version satisfies an npm-style range.
 * Prerelease gating follows npm semver: a prerelease only satisfies an AND
 * set when at least one comparator in that set carries a prerelease with the
 * same major.minor.patch tuple.
 */
export function satisfiesRange(rawVersion, rawRange) {
  const version = typeof rawVersion === 'string' ? parseVersion(rawVersion) : rawVersion
  if (!version) return false
  const range = String(rawRange ?? '').trim()
  if (!range || range === '*') return true
  for (const setText of range.split('||')) {
    const comparators = parseRangeSet(setText)
    if (!comparators.length) continue
    if (!comparators.every(comparator => comparatorMatches(version, comparator))) continue
    if (version.prerelease.length > 0) {
      const allowed = comparators.some(comparator => comparator.version && comparator.version.prerelease.length > 0
        && comparator.version.major === version.major
        && comparator.version.minor === version.minor
        && comparator.version.patch === version.patch)
      if (!allowed) continue
    }
    return true
  }
  return false
}

/** Read the single-source Node and DSH engine requirements for a repository. */
export function readEngines(repoRoot) {
  const root = resolve(repoRoot)
  const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  let bundleEngines = {}
  try {
    const bundlePkg = JSON.parse(readFileSync(join(root, 'packages', 'bundle', 'science', 'package.json'), 'utf8'))
    bundleEngines = bundlePkg.engines ?? {}
  } catch {
    bundleEngines = {}
  }
  return {
    node: rootPkg.engines?.node ?? null,
    dsh: bundleEngines.dsh ?? rootPkg.engines?.dsh ?? null,
    rootDsh: rootPkg.engines?.dsh ?? null,
    pnpm: rootPkg.engines?.pnpm ?? null,
  }
}

/** Extract the first SemVer token from CLI output such as `dsh --version`. */
export function parseDshCliVersion(output) {
  const match = /(?:^|[^\d])(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/m.exec(String(output ?? ''))
  return match ? match[1] : null
}

export function checkNodeVersion(version, requirement) {
  const ok = satisfiesRange(version, requirement)
  return {
    ok,
    version,
    requirement,
    message: ok
      ? `Node.js ${version} satisfies engines.node "${requirement}".`
      : `Node.js ${version} does not satisfy engines.node "${requirement}". Run this command through scripts\\dev-run.cmd (it puts the DSH bundled Node on PATH).`,
  }
}

export function checkDshVersion(version, requirement) {
  const ok = satisfiesRange(version, requirement)
  return {
    ok,
    version,
    requirement,
    message: ok
      ? `DSH Desktop ${version} satisfies bundle engines.dsh "${requirement}".`
      : `DSH Desktop ${version} does not satisfy bundle engines.dsh "${requirement}". Update the official DeepSeek Harness Desktop to a supported release (or set WERDEN_DSH_DESKTOP_ROOT to another installation).`,
  }
}

function parseFlags(argv) {
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2)
      const value = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true'
      flags[key] = value
    }
  }
  return flags
}

function runCli() {
  const [command, ...rest] = process.argv.slice(2)
  const flags = parseFlags(rest)
  const repoRoot = resolve(flags.root ?? join(fileURLToPath(new URL('.', import.meta.url)), '..'))
  if (command === 'engines') {
    console.log(JSON.stringify({ repoRoot, ...readEngines(repoRoot) }, null, 2))
    return 0
  }
  if (command === 'check-node') {
    const engines = readEngines(repoRoot)
    const result = checkNodeVersion(flags.version ?? process.version, engines.node ?? '*')
    console.log(result.message)
    return result.ok ? 0 : 1
  }
  if (command === 'check-dsh') {
    const engines = readEngines(repoRoot)
    const result = checkDshVersion(flags.version ?? '', engines.dsh ?? '*')
    console.log(result.message)
    return result.ok ? 0 : 1
  }
  console.error('Usage: node scripts/dev-env.mjs <engines|check-node|check-dsh> [--root <repo>] [--version <v>]')
  return 2
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(runCli())
}
