#!/usr/bin/env node
/**
 * Generate a deterministic CHANGELOG section and GitHub Release notes from
 * Conventional Commits between two refs. It only writes CHANGELOG.md or a notes
 * file when explicitly asked; it never commits, tags, or publishes.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isValidNextVersion, isValidStableVersion } from './release-version.mjs'
import { readJsonOrJsonc } from './dsh-gate.mjs'

const CONVENTIONAL_RE = /^([A-Za-z]+)(?:\(([^)]+)\))?(!)?:\s+(.+)$/

export function todayDate(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

export function parseCommitMessage(hash, message) {
  const text = String(message)
  const firstLine = text.split(/\r?\n/, 1)[0]?.trim() ?? ''
  const match = CONVENTIONAL_RE.exec(firstLine)
  if (!match) {
    return { hash, subject: firstLine, type: 'other', scope: null, summary: firstLine, breaking: false }
  }
  const type = match[1].toLowerCase()
  const scope = match[2]?.trim() ?? null
  const breaking = match[3] === '!' || /^BREAKING[ -]CHANGE:/m.test(text)
  return { hash, subject: firstLine, type, scope, summary: match[4].trim(), breaking }
}

export function shouldSkipCommit(commit) {
  if (!commit) return true
  if (commit.type === 'release') return true
  if (commit.type === 'chore' && commit.scope === 'release') return true
  if (/^release(?::|\()/i.test(commit.subject)) return true
  return false
}

export function collectGitCommits(rootDir, { from, to = 'HEAD' } = {}) {
  const range = from ? `${from}..${to}` : to
  const result = spawnSync('git', ['log', '--no-merges', '--format=%H%x1f%B%x1e', range], {
    cwd: rootDir,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.status !== 0) {
    throw new Error(`git log failed: ${(result.stderr || result.stdout || '').trim()}`)
  }
  return result.stdout
    .split('\x1e')
    .map(record => record.trim())
    .filter(Boolean)
    .map(record => {
      const separator = record.indexOf('\x1f')
      const hash = record.slice(0, separator)
      const message = record.slice(separator + 1)
      return parseCommitMessage(hash, message)
    })
    .filter(commit => !shouldSkipCommit(commit))
}

export function groupCommits(commits) {
  const grouped = { breaking: [], features: [], fixes: [], other: [] }
  for (const commit of commits) {
    if (commit.breaking) grouped.breaking.push(commit)
    else if (commit.type === 'feat') grouped.features.push(commit)
    else if (commit.type === 'fix') grouped.fixes.push(commit)
    else grouped.other.push(commit)
  }
  return grouped
}

function bulletOf(commit) {
  const scope = commit.scope ? `**${commit.scope}:** ` : ''
  const shortHash = String(commit.hash).slice(0, 7)
  return `- ${scope}${commit.summary} (\`${shortHash}\`)`
}

export function renderChangelogSection({ version, date, channel, dsh, commits }) {
  const effectiveChannel = channel ?? (isValidNextVersion(version) ? 'next' : 'stable')
  if (effectiveChannel === 'stable' && !isValidStableVersion(version)) {
    throw new Error(`Stable changelog version must be X.Y.Z, got "${String(version)}"`)
  }
  if (effectiveChannel === 'next' && !isValidNextVersion(version)) {
    throw new Error(`Next changelog version must be X.Y.Z-next.YYYYMMDD[.N], got "${String(version)}"`)
  }
  const grouped = groupCommits(commits)
  const lines = [`## [${version}] - ${date}`, '']
  lines.push(`- Channel: ${effectiveChannel === 'next' ? 'Next' : 'Stable'}`)
  if (dsh) {
    lines.push(`- Supported DSH: \`${dsh}\``)
    lines.push(
      '- DSH prerequisite: DSH must satisfy the declared engines.dsh range above. Below its lower bound the host disables this plugin before its UI can show upgrade guidance; use a complete installer or upgrade DSH first.',
    )
  }
  lines.push('')
  const sections = [
    ['Breaking Changes', grouped.breaking],
    ['Features', grouped.features],
    ['Fixes', grouped.fixes],
    ['Other Changes', grouped.other],
  ]
  for (const [heading, entries] of sections) {
    if (entries.length === 0) continue
    lines.push(`### ${heading}`, '')
    for (const commit of entries) lines.push(bulletOf(commit))
    lines.push('')
  }
  if (commits.length === 0) {
    lines.push('### Other Changes', '', `- Release ${version}.`, '')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Insert or replace one version section in CHANGELOG.md content. */
export function updateChangelogText(existingText, version, section) {
  const sectionText = section.trimEnd()
  const text = String(existingText ?? '').replaceAll('\r\n', '\n')
  if (text.trim() === '') return `# Changelog\n\n${sectionText}\n`
  const lines = text.split('\n')
  const headingRe = new RegExp(`^## \\[${escapeRegExp(version)}\\](?:\\s|$)`)
  const start = lines.findIndex(line => headingRe.test(line))
  if (start !== -1) {
    let end = lines.length
    for (let index = start + 1; index < lines.length; index += 1) {
      if (/^## \[/.test(lines[index])) {
        end = index
        break
      }
    }
    const next = [...lines.slice(0, start), ...sectionText.split('\n'), '', ...lines.slice(end)]
    return `${next.join('\n').trimEnd()}\n`
  }
  let insertAt = lines.findIndex(line => /^## \[/.test(line))
  if (insertAt === -1) {
    const trimmed = text.trimEnd()
    return `${trimmed}\n\n${sectionText}\n`
  }
  // Insert after a leading top-level title and its blank line when present.
  const before = lines.slice(0, insertAt)
  const after = lines.slice(insertAt)
  while (before.length > 0 && before[before.length - 1].trim() === '') before.pop()
  const next = before.length === 0
    ? [...sectionText.split('\n'), '', ...after]
    : [...before, '', ...sectionText.split('\n'), '', ...after]
  return `${next.join('\n').trimEnd()}\n`
}

function parseOptions(argv, booleanFlags = new Set()) {
  const command = argv[0]
  const options = {}
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`)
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
  return { command, options }
}

const USAGE = `Usage:
  node scripts/release-changelog.mjs generate --version VERSION [--channel stable|next]
      [--date YYYY-MM-DD] [--from REF] [--to REF] [--root DIR]
      [--changelog FILE] [--notes-file FILE] [--write] [--json]`

async function main(argv) {
  const { command, options } = parseOptions(argv, new Set(['write', 'json']))
  if (command !== 'generate') throw new Error(USAGE)
  if (!options.version) throw new Error('generate requires --version')
  const version = options.version
  const channel = options.channel ?? (isValidNextVersion(version) ? 'next' : 'stable')
  if (!['stable', 'next'].includes(channel)) throw new Error('--channel must be stable or next')
  if (channel === 'stable' && !isValidStableVersion(version)) throw new Error(`Stable version must be X.Y.Z, got ${version}`)
  if (channel === 'next' && !isValidNextVersion(version)) throw new Error(`Next version must be X.Y.Z-next.YYYYMMDD[.N], got ${version}`)
  const date = options.date ?? todayDate()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Invalid --date "${date}"; expected YYYY-MM-DD`)
  const rootDir = resolve(options.root ?? join(import.meta.dirname, '..'))
  const rootPkg = readJsonOrJsonc(join(rootDir, 'package.json'))
  const commits = collectGitCommits(rootDir, { from: options.from, to: options.to ?? 'HEAD' })
  const section = renderChangelogSection({
    version,
    date,
    channel,
    dsh: rootPkg.engines?.dsh,
    commits,
  })
  const changelogPath = resolve(options.changelog ?? join(rootDir, 'CHANGELOG.md'))
  let changelogWritten = false
  if (options.write) {
    const existing = existsSync(changelogPath) ? readFileSync(changelogPath, 'utf8') : ''
    writeFileSync(changelogPath, updateChangelogText(existing, version, section), 'utf8')
    changelogWritten = true
  }
  let notesWritten = false
  if (options.notesFile) {
    const notesPath = resolve(options.notesFile)
    writeFileSync(notesPath, section, 'utf8')
    notesWritten = true
  }
  const summary = {
    version,
    channel,
    date,
    from: options.from ?? null,
    to: options.to ?? 'HEAD',
    commitCount: commits.length,
    groups: Object.fromEntries(Object.entries(groupCommits(commits)).map(([key, list]) => [key, list.length])),
    changelogPath,
    changelogWritten,
    notesWritten,
  }
  if (options.json) console.log(JSON.stringify(summary, null, 2))
  else if (!options.write && !options.notesFile) process.stdout.write(section)
  else console.log(`[PASS] changelog ${version}: ${commits.length} commits; changelogWritten=${changelogWritten}; notesWritten=${notesWritten}`)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    await main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
