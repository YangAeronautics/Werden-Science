#!/usr/bin/env node
/**
 * Release version policy and lockstep workspace version tooling.
 *
 * Stable tags/versions: vX.Y.Z / X.Y.Z
 * Next tags/versions:   vX.Y.Z-next.YYYYMMDD[.N] / X.Y.Z-next.YYYYMMDD[.N]
 * Legacy -rN tags are deliberately rejected as automatic-update release versions.
 *
 * This tool only edits manifests locally when `--write` is passed; it never tags,
 * pushes, publishes, or edits a changelog (use release-changelog.mjs for that).
 */

import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { listPackageEntries, readJsonOrJsonc } from './dsh-gate.mjs'

const STABLE_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const NEXT_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-next\.(\d{8})(?:\.(\d+))?$/
const LEGACY_TAG_VERSION_RE = /-r\d+(?:$|[-.])/i

export function isValidStableVersion(value) {
  return typeof value === 'string' && STABLE_RE.test(value)
}

export function parseNextVersion(value) {
  if (typeof value !== 'string') return null
  const match = NEXT_RE.exec(value)
  if (!match) return null
  const date = match[4]
  if (!isValidDateStamp(date)) return null
  const build = match[5] === undefined ? 0 : Number.parseInt(match[5], 10)
  if (!Number.isSafeInteger(build) || build < 0) return null
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
    date,
    build,
    hasBuildSuffix: match[5] !== undefined,
  }
}

export function isValidNextVersion(value) {
  return parseNextVersion(value) !== null
}

export function isValidReleaseVersion(value) {
  return isValidStableVersion(value) || isValidNextVersion(value)
}

export function assertReleaseVersion(value) {
  if (isValidStableVersion(value) || isValidNextVersion(value)) return value
  if (typeof value === 'string' && LEGACY_TAG_VERSION_RE.test(value)) {
    throw new Error(
      `Version "${value}" uses the retired -rN distribution-revision scheme. ` +
      'Use stable X.Y.Z or Next X.Y.Z-next.YYYYMMDD[.N] (with tag vX.Y.Z[-next.YYYYMMDD[.N]]).',
    )
  }
  throw new Error(
    `Invalid release version "${String(value)}": expected X.Y.Z (stable) or X.Y.Z-next.YYYYMMDD[.N] (Next)`,
  )
}

export function isValidDateStamp(value) {
  if (typeof value !== 'string' || !/^\d{8}$/.test(value)) return false
  const year = Number.parseInt(value.slice(0, 4), 10)
  const month = Number.parseInt(value.slice(4, 6), 10)
  const day = Number.parseInt(value.slice(6, 8), 10)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function todayStamp(date = new Date()) {
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`
}

function partsOf(value) {
  const next = parseNextVersion(value)
  if (next !== null) return next
  const match = STABLE_RE.exec(value)
  if (!match) throw new Error(`Invalid release version: ${String(value)}`)
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
    date: null,
    build: 0,
    hasBuildSuffix: false,
  }
}

/** SemVer ordering for the repository's stable and Next-date version scheme. */
export function compareVersions(left, right) {
  const a = partsOf(left)
  const b = partsOf(right)
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1
  }
  if (a.date === null && b.date === null) return 0
  if (a.date === null) return 1 // stable > its prerelease
  if (b.date === null) return -1
  if (a.date !== b.date) return a.date > b.date ? 1 : -1
  if (a.hasBuildSuffix !== b.hasBuildSuffix) return a.hasBuildSuffix ? 1 : -1
  if (a.build !== b.build) return a.build > b.build ? 1 : -1
  return 0
}

export function isGreaterReleaseVersion(candidate, current) {
  assertReleaseVersion(candidate)
  assertReleaseVersion(current)
  return compareVersions(candidate, current) > 0
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

export function readWorkspaceVersions(rootDir) {
  const rootAbs = resolve(rootDir)
  const rootManifestPath = join(rootAbs, 'package.json')
  const rootManifest = readJsonOrJsonc(rootManifestPath)
  // Include BOTH public and private workspace packages (for example the private
  // @werden-science/dsh-forum community package): the manifests gate requires every
  // package version to match root, so release bumps must keep them in lockstep too.
  const entries = listPackageEntries(rootAbs)
    .map(entry => ({
      dir: entry.dir,
      name: entry.manifest.name,
      version: entry.manifest.version,
      private: entry.manifest.private === true,
      manifestPath: join(rootAbs, entry.dir, 'package.json'),
    }))
  const versions = new Set([rootManifest.version, ...entries.map(entry => entry.version)])
  return {
    rootDir: rootAbs,
    rootManifestPath,
    rootVersion: rootManifest.version,
    packages: entries,
    publicPackages: entries.filter(entry => !entry.private),
    privatePackages: entries.filter(entry => entry.private),
    versions: [...versions],
    consistent: versions.size === 1,
  }
}

export function planVersionBump(rootDir, targetVersion) {
  assertReleaseVersion(targetVersion)
  const workspace = readWorkspaceVersions(rootDir)
  if (!workspace.consistent) {
    throw new Error(
      `Workspace versions are not lockstep: root=${String(workspace.rootVersion)} packages=` +
      workspace.packages.map(entry => `${entry.name}@${entry.version}`).join(', '),
    )
  }
  if (workspace.packages.length === 0) throw new Error('No workspace packages found under packages/*/*')
  if (!isGreaterReleaseVersion(targetVersion, workspace.rootVersion)) {
    throw new Error(
      `Target version ${targetVersion} must be strictly greater than current workspace version ${workspace.rootVersion}`,
    )
  }
  return {
    version: targetVersion,
    previous: workspace.rootVersion,
    rootDir: workspace.rootDir,
    rootManifestPath: workspace.rootManifestPath,
    packages: workspace.packages.map(entry => ({
      name: entry.name,
      dir: entry.dir,
      private: entry.private,
      manifestPath: entry.manifestPath,
      previous: entry.version,
      version: targetVersion,
    })),
    files: [
      { path: workspace.rootManifestPath, kind: 'root', name: readJson(workspace.rootManifestPath).name },
      ...workspace.packages.map(entry => ({ path: entry.manifestPath, kind: 'package', name: entry.name })),
    ],
  }
}

export function applyVersionBump(plan) {
  const rootManifest = readJson(plan.rootManifestPath)
  writeJson(plan.rootManifestPath, { ...rootManifest, version: plan.version })
  for (const pkg of plan.packages) {
    const manifest = readJson(pkg.manifestPath)
    writeJson(pkg.manifestPath, { ...manifest, version: plan.version })
  }
  const after = readWorkspaceVersions(plan.rootDir)
  if (!after.consistent || after.rootVersion !== plan.version) {
    throw new Error(`Version write verification failed; workspace versions are ${after.versions.join(', ')}`)
  }
  return plan.files
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function nextVersionForDate(baseVersion, { date, existingTags = [] } = {}) {
  if (!isValidStableVersion(baseVersion)) {
    throw new Error(`Next base version must be a stable X.Y.Z version, got "${String(baseVersion)}"`)
  }
  const stamp = date ?? todayStamp()
  if (!isValidDateStamp(stamp)) throw new Error(`Invalid Next date stamp "${String(stamp)}"; expected a real YYYYMMDD date`)
  const escaped = escapeRegExp(baseVersion)
  const pattern = new RegExp(`^(?:v)?${escaped}-next\\.${stamp}(?:\\.(\\d+))?$`)
  let sawBase = false
  let maxBuild = 0
  for (const rawTag of existingTags) {
    const tag = String(rawTag).trim().replace(/^refs\/tags\//, '')
    const match = pattern.exec(tag)
    if (!match) continue
    sawBase = true
    const build = match[1] === undefined ? 0 : Number.parseInt(match[1], 10)
    if (Number.isSafeInteger(build) && build > maxBuild) maxBuild = build
  }
  if (!sawBase) return `${baseVersion}-next.${stamp}`
  return `${baseVersion}-next.${stamp}.${maxBuild + 1}`
}

function conventionalSubjectParts(message) {
  const firstLine = String(message).split(/\r?\n/, 1)[0]?.trim() ?? ''
  const match = /^([A-Za-z]+)(?:\(([^)]+)\))?(!)?:\s+(.+)$/.exec(firstLine)
  if (!match) return { type: null, scope: null, breaking: false, summary: firstLine }
  const breakingFooter = /^BREAKING[ -]CHANGE:/m.test(String(message))
  return {
    type: match[1].toLowerCase(),
    scope: match[2]?.trim() ?? null,
    breaking: match[3] === '!' || breakingFooter,
    summary: match[4].trim(),
  }
}

/** Compute the next stable base version using Conventional Commits. */
export function nextBaseVersion(currentVersion, commitMessages) {
  if (!isValidStableVersion(currentVersion)) {
    throw new Error(`Current version for next-base must be stable X.Y.Z, got "${String(currentVersion)}"`)
  }
  let feature = false
  let breaking = false
  for (const message of commitMessages) {
    const parsed = conventionalSubjectParts(message)
    if (parsed.type === 'feat') feature = true
    if (parsed.breaking) breaking = true
  }
  const [major, minor, patch] = currentVersion.split('.').map(Number)
  if (feature || breaking) return { version: `${major}.${minor + 1}.0`, feature, breaking, level: 'minor' }
  return { version: `${major}.${minor}.${patch + 1}`, feature, breaking, level: 'patch' }
}

export function collectGitCommitMessages(rootDir, { from, to = 'HEAD' } = {}) {
  const range = from ? `${from}..${to}` : to
  const result = spawnSync('git', ['log', '--no-merges', '--format=%B%x1e', range], {
    cwd: rootDir,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.status !== 0) {
    throw new Error(`git log failed: ${(result.stderr || result.stdout || '').trim()}`)
  }
  return result.stdout.split('\x1e').map(part => part.trim()).filter(Boolean)
}

function readMessagesFile(path) {
  const text = readFileSync(path, 'utf8')
  return text.includes('\x1e')
    ? text.split('\x1e').map(part => part.trim()).filter(Boolean)
    : text.split(/\r?\n\r?\n/).map(part => part.trim()).filter(Boolean)
}

function parseOptions(argv, booleanFlags = new Set()) {
  const command = argv[0]
  const options = {}
  const positionals = []
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) {
      positionals.push(arg)
      continue
    }
    const eq = arg.indexOf('=')
    const key = (eq === -1 ? arg.slice(2) : arg.slice(2, eq)).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
    if (eq !== -1) {
      options[key] = arg.slice(eq + 1)
    } else if (booleanFlags.has(key)) {
      options[key] = true
    } else {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) throw new Error(`--${arg.slice(2)} requires a value`)
      options[key] = value
      index += 1
    }
  }
  return { command, options, positionals }
}

const USAGE = `Usage:
  node scripts/release-version.mjs current [--root DIR] [--json]
  node scripts/release-version.mjs bump --version X.Y.Z[-next.YYYYMMDD[.N]] [--root DIR] [--write] [--json]
  node scripts/release-version.mjs next-version --base-version X.Y.Z [--date YYYYMMDD] [--tags-file FILE] [--json]
  node scripts/release-version.mjs next-base --current-version X.Y.Z [--from REF] [--to REF] [--subjects-file FILE] [--root DIR] [--json]`

async function main(argv) {
  const { command, options } = parseOptions(argv, new Set(['write', 'json']))
  const rootDir = resolve(options.root ?? join(import.meta.dirname, '..'))

  if (command === 'current') {
    const workspace = readWorkspaceVersions(rootDir)
    if (options.json) {
      console.log(JSON.stringify(workspace, null, 2))
    } else {
      console.log(`root ${workspace.rootVersion}`)
      for (const pkg of workspace.packages) console.log(`${pkg.name}@${pkg.version} (${pkg.dir})${pkg.private ? ' [private]' : ''}`)
      console.log(
        workspace.consistent
          ? `[PASS] ${workspace.packages.length + 1} manifests are lockstep at ${workspace.rootVersion} (${workspace.publicPackages.length} public, ${workspace.privatePackages.length} private)`
          : `[FAIL] versions are not lockstep: ${workspace.versions.join(', ')}`,
      )
    }
    if (!workspace.consistent) process.exitCode = 1
    return
  }

  if (command === 'bump') {
    if (!options.version) throw new Error('bump requires --version')
    const plan = planVersionBump(rootDir, options.version)
    let written = false
    if (options.write) {
      applyVersionBump(plan)
      written = true
    }
    if (options.json) {
      console.log(JSON.stringify({ ...plan, written }, null, 2))
    } else {
      const publicCount = plan.packages.filter(pkg => !pkg.private).length
      const privateCount = plan.packages.length - publicCount
      console.log(`${written ? '[written]' : '[dry-run]'} bump ${plan.previous} -> ${plan.version}: root + ${plan.packages.length} package manifests (${publicCount} public, ${privateCount} private)`)
      for (const file of plan.files) console.log(`  ${file.kind}: ${file.name}`)
      if (!written) console.log('  re-run with --write to apply')
    }
    return
  }

  if (command === 'next-version') {
    if (!options.baseVersion) throw new Error('next-version requires --base-version')
    const tags = options.tagsFile ? readFileSync(resolve(options.tagsFile), 'utf8').split(/\r?\n/) : []
    const version = nextVersionForDate(options.baseVersion, { date: options.date, existingTags: tags })
    if (options.json) console.log(JSON.stringify({ baseVersion: options.baseVersion, date: options.date ?? todayStamp(), version, tag: `v${version}` }, null, 2))
    else console.log(version)
    return
  }

  if (command === 'next-base') {
    const currentVersion = options.currentVersion ?? readWorkspaceVersions(rootDir).rootVersion
    let messages
    if (options.subjectsFile) {
      messages = readMessagesFile(resolve(options.subjectsFile))
    } else {
      messages = collectGitCommitMessages(rootDir, { from: options.from, to: options.to })
    }
    const result = nextBaseVersion(currentVersion, messages)
    if (options.json) console.log(JSON.stringify({ currentVersion, ...result, commitCount: messages.length }, null, 2))
    else console.log(result.version)
    return
  }

  throw new Error(USAGE)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    await main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
