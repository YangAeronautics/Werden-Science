#!/usr/bin/env node
/**
 * Release gate: fail when the repository has open P0 / release-blocker issues.
 * Reads GH_TOKEN/GITHUB_TOKEN for live GitHub API calls; `--fixture FILE` is for
 * offline dry-runs and tests. Never prints the token.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const DEFAULT_BLOCKING_LABELS = ['p0', 'release-blocker']

function labelsOf(issue) {
  return (issue.labels ?? [])
    .map(label => (typeof label === 'string' ? label : label?.name ?? ''))
    .map(name => name.trim().toLowerCase())
    .filter(Boolean)
}

export function findBlockingIssues(issues, blockingLabels = DEFAULT_BLOCKING_LABELS) {
  const blocked = new Set(blockingLabels.map(label => label.trim().toLowerCase()).filter(Boolean))
  return issues
    .filter(issue => issue && typeof issue === 'object' && !issue.pull_request && issue.state !== 'closed')
    .filter(issue => labelsOf(issue).some(label => blocked.has(label)))
    .map(issue => ({
      number: issue.number,
      title: issue.title,
      url: issue.html_url ?? issue.url ?? null,
      state: issue.state ?? 'open',
      labels: labelsOf(issue),
    }))
}

export async function fetchOpenIssues({ repo, token, fetchImpl = globalThis.fetch }) {
  if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo)) throw new Error('--repo must be owner/name')
  if (!token) throw new Error('missing GH_TOKEN/GITHUB_TOKEN for live GitHub API check')
  if (typeof fetchImpl !== 'function') throw new Error('fetch is unavailable in this Node runtime')
  const issues = []
  for (let page = 1; page <= 100; page += 1) {
    const url = `https://api.github.com/repos/${repo}/issues?state=open&per_page=100&page=${page}`
    const response = await fetchImpl(url, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'user-agent': 'werden-science-release-gate',
        'x-github-api-version': '2022-11-28',
      },
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(`GitHub issues API returned HTTP ${response.status} for ${url}: ${detail.slice(0, 300)}`)
    }
    const batch = await response.json()
    if (!Array.isArray(batch)) throw new Error('GitHub issues API returned a non-array response')
    issues.push(...batch)
    if (batch.length < 100) break
  }
  return issues
}

function parseOptions(argv) {
  const options = { labels: DEFAULT_BLOCKING_LABELS.join(','), json: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--json') {
      options.json = true
      continue
    }
    if (arg === '--repo' || arg === '--labels' || arg === '--fixture' || arg === '--token-env') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} requires a value`)
      options[arg.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value
      index += 1
      continue
    }
    if (arg.startsWith('--repo=') || arg.startsWith('--labels=') || arg.startsWith('--fixture=') || arg.startsWith('--token-env=')) {
      const eq = arg.indexOf('=')
      const key = arg.slice(2, eq).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
      options[key] = arg.slice(eq + 1)
      continue
    }
    throw new Error(`unknown argument: ${arg}`)
  }
  return options
}

async function main(argv) {
  const options = parseOptions(argv)
  const blockingLabels = String(options.labels).split(',').map(label => label.trim()).filter(Boolean)
  if (blockingLabels.length === 0) throw new Error('--labels must name at least one label')
  let issues
  let source
  if (options.fixture) {
    const parsed = JSON.parse(readFileSync(resolve(options.fixture), 'utf8'))
    issues = Array.isArray(parsed) ? parsed : parsed.issues
    if (!Array.isArray(issues)) throw new Error('fixture must be an issues array or { issues: [] }')
    source = `fixture:${resolve(options.fixture)}`
  } else {
    const tokenEnv = options.tokenEnv ?? 'GH_TOKEN'
    const token = process.env[tokenEnv] || process.env.GITHUB_TOKEN
    issues = await fetchOpenIssues({ repo: options.repo, token })
    source = `github:${options.repo}`
  }
  const blockers = findBlockingIssues(issues, blockingLabels)
  const result = {
    ok: blockers.length === 0,
    labels: blockingLabels,
    checkedIssues: issues.length,
    source,
    blockers,
  }
  if (options.json) console.log(JSON.stringify(result, null, 2))
  else if (result.ok) console.log(`[PASS] 0 open blocking issues (${blockingLabels.join(', ')}); checked ${issues.length} open issues`)
  else {
    console.error(`[FAIL] ${blockers.length} open release blocker(s) (${blockingLabels.join(', ')}):`)
    for (const blocker of blockers) console.error(`  - #${blocker.number} ${blocker.title} [${blocker.labels.join(', ')}] ${blocker.url ?? ''}`)
  }
  if (!result.ok) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    await main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
