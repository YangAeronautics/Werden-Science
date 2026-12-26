#!/usr/bin/env node
/**
 * npm publish plan for released Werden Science tarballs.
 *
 * Reads a GitHub Release asset directory (24 tarballs + release-manifest.json +
 * SHA256SUMS), verifies every tarball against both checksum sources, and prints
 * the packages in internal-dependency order (dependencies first, the
 * `@werden-science/dsh-science` entry bundle last).
 *
 * The npm workflow publishes exactly these verified bytes, so npm and the
 * GitHub Release stay byte-identical. It never rebuilds or re-packs.
 *
 *   node scripts/npm-publish-plan.mjs --dir <release-dir> --version <X.Y.Z[-next.*]> [--json]
 *
 * Exit code 1 with an error list when anything does not match.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const EXPECTED_PUBLIC_PACKAGES = 24
export const ENTRY_PACKAGE = '@werden-science/dsh-science'

export function parseSha256Sums(text) {
  const sums = new Map()
  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const match = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(trimmed)
    if (!match) throw new Error(`malformed SHA256SUMS line: ${trimmed}`)
    sums.set(match[2].trim(), match[1])
  }
  return sums
}

/** Kahn topological sort over internal @werden-science dependencies; ties sorted by name, entry last. */
export function orderPackages(packages) {
  const names = new Set(packages.map(pkg => pkg.name))
  const byName = new Map(packages.map(pkg => [pkg.name, pkg]))
  const deps = new Map(packages.map(pkg => [
    pkg.name,
    new Set(Object.keys(pkg.dependencies ?? {}).filter(dep => names.has(dep) && dep !== pkg.name)),
  ]))
  const ordered = []
  const remaining = new Set(names)
  while (remaining.size > 0) {
    const ready = [...remaining].filter(name => [...deps.get(name)].every(dep => !remaining.has(dep))).sort((a, b) => {
      if (a === ENTRY_PACKAGE) return 1
      if (b === ENTRY_PACKAGE) return -1
      return a.localeCompare(b)
    })
    if (ready.length === 0) throw new Error(`dependency cycle among: ${[...remaining].sort().join(', ')}`)
    const next = ready[0]
    ordered.push(byName.get(next))
    remaining.delete(next)
  }
  return ordered
}

export function buildPublishPlan({ manifest, sums, readTarball, version }) {
  const errors = []
  if (!manifest || !Array.isArray(manifest.packages)) {
    return { errors: ['release-manifest.json has no packages array'], packages: [] }
  }
  if (manifest.version !== version) errors.push(`manifest version ${manifest.version} != requested ${version}`)
  if (manifest.packages.length !== EXPECTED_PUBLIC_PACKAGES) {
    errors.push(`expected ${EXPECTED_PUBLIC_PACKAGES} public packages, manifest lists ${manifest.packages.length}`)
  }
  const seen = new Set()
  for (const pkg of manifest.packages) {
    const label = pkg.name ?? '<unnamed>'
    if (typeof pkg.name !== 'string' || !pkg.name.startsWith('@werden-science/')) errors.push(`${label}: not an @werden-science package`)
    if (seen.has(pkg.name)) errors.push(`${label}: listed twice`)
    seen.add(pkg.name)
    if (pkg.version !== version) errors.push(`${label}: version ${pkg.version} != ${version}`)
    const expectedFile = `${String(pkg.name).replace(/^@/, '').replace('/', '-')}-${version}.tgz`
    if (pkg.tarball !== expectedFile) errors.push(`${label}: tarball ${pkg.tarball} != ${expectedFile}`)
    const listed = sums.get(pkg.tarball)
    if (!listed) errors.push(`${label}: ${pkg.tarball} missing from SHA256SUMS`)
    else if (listed !== pkg.sha256) errors.push(`${label}: SHA256SUMS and release-manifest.json disagree`)
    const bytes = readTarball(pkg.tarball)
    if (!bytes) {
      errors.push(`${label}: ${pkg.tarball} not found in release directory`)
      continue
    }
    const actual = createHash('sha256').update(bytes).digest('hex')
    if (actual !== pkg.sha256) errors.push(`${label}: tarball sha256 ${actual} != manifest ${pkg.sha256}`)
    if (typeof pkg.size === 'number' && pkg.size !== bytes.length) errors.push(`${label}: size ${bytes.length} != manifest ${pkg.size}`)
  }
  if (errors.length > 0) return { errors, packages: [] }
  let ordered = []
  try {
    ordered = orderPackages(manifest.packages)
  } catch (cause) {
    return { errors: [cause instanceof Error ? cause.message : String(cause)], packages: [] }
  }
  return {
    errors,
    packages: ordered.map(pkg => ({ name: pkg.name, version: pkg.version, tarball: pkg.tarball, sha256: pkg.sha256 })),
  }
}

function parseArgs(argv) {
  const options = { json: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--json') options.json = true
    else if (arg === '--dir') options.dir = argv[++i]
    else if (arg === '--version') options.version = argv[++i]
    else throw new Error(`unknown argument: ${arg}`)
  }
  if (!options.dir || !options.version) throw new Error('usage: npm-publish-plan.mjs --dir <release-dir> --version <version> [--json]')
  return options
}

function main(argv) {
  const options = parseArgs(argv)
  const dir = resolve(options.dir)
  const manifestPath = join(dir, 'release-manifest.json')
  const sumsPath = join(dir, 'SHA256SUMS')
  if (!existsSync(manifestPath) || !existsSync(sumsPath)) {
    console.error(`release directory must contain release-manifest.json and SHA256SUMS: ${dir}`)
    return 1
  }
  const plan = buildPublishPlan({
    manifest: JSON.parse(readFileSync(manifestPath, 'utf8')),
    sums: parseSha256Sums(readFileSync(sumsPath, 'utf8')),
    readTarball: file => (existsSync(join(dir, file)) ? readFileSync(join(dir, file)) : null),
    version: options.version,
  })
  if (options.json) console.log(JSON.stringify(plan, null, 2))
  else if (plan.errors.length === 0) for (const pkg of plan.packages) console.log(pkg.tarball)
  if (plan.errors.length > 0) {
    for (const error of plan.errors) console.error(`[FAIL] ${error}`)
    return 1
  }
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = main(process.argv.slice(2))
}
