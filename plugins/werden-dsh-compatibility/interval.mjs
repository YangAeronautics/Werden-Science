// Offline consistency check only: no release decision, no fetching or executing supplied references.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import semver from 'semver'

const statuses = new Set(['PASS', 'FAIL', 'BLOCKED', 'NOT_RUN', 'EXTERNAL_REQUIRED'])
const surfaces = ['Web', 'Desktop']
const text = s => typeof s === 'string' && s.length > 0 && s === s.trim()
const hash = s => text(s) && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(s)
const requireInput = (ok, message) => { if (!ok) throw new TypeError(message) }

export function checkInterval(input) {
  const { source, target, floor, versions, results, artifact, platform, channel, preflight, preflightEvidence } = input
  requireInput(text(source) && text(platform) && text(channel) && hash(artifact), 'Missing source, platform, channel or fixed artifact')
  requireInput(Array.isArray(versions) && versions.length && versions[0] === target && versions.includes(floor), 'Invalid target, floor or release list')
  for (const [i, v] of versions.entries()) {
    requireInput(text(v) && semver.valid(v) === v && (!i || semver.gt(versions[i-1], v)), 'Versions must be exact, unique and descending')
  }
  requireInput(statuses.has(preflight) && Array.isArray(results), 'Invalid preflight or results')
  const rows = new Map(), evidence = new Set()
  if (text(preflightEvidence)) evidence.add(preflightEvidence)
  for (const row of results) {
    requireInput(versions.includes(row.version) && surfaces.includes(row.surface) && statuses.has(row.status), 'Unknown version, surface or status')
    const key = `${row.version}/${row.surface}`
    requireInput(!rows.has(key), 'Duplicate evidence row')
    if (row.status === 'PASS' && text(row.evidence)) {
      requireInput(!evidence.has(row.evidence), 'Reused evidence ID')
      evidence.add(row.evidence)
    }
    rows.set(key, row)
  }
  const contiguous = []
  const summary = firstGap => ({ scope: 'record consistency only; not release authorization', target, requestedFloor: floor, contiguous, lowestRecorded: contiguous.at(-1) ?? null, firstGap })
  if (preflight !== 'PASS' || !text(preflightEvidence)) return summary({version:target, stage:'preflight', reason:preflight === 'PASS' ? 'missing evidence' : preflight})
  for (const version of versions.slice(0, versions.indexOf(floor)+1)) {
    const issues = []
    for (const surface of surfaces) {
      const row = rows.get(`${version}/${surface}`)
      let reason
      if (!row) reason = 'NOT_RUN'
      else if (row.status !== 'PASS') reason = row.status
      else if (!text(row.evidence)) reason = 'missing evidence'
      else if (row.artifact !== artifact || row.platform !== platform || row.channel !== channel) reason = 'artifact, platform or channel mismatch'
      if (reason) issues.push({surface, reason})
    }
    if (issues.length) return summary({ version, stage:'host', issues })
    contiguous.push(version)
  }
  return summary(null)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    requireInput(process.argv.length === 3, 'Usage: node interval.mjs <summary.json>')
    const report = checkInterval(JSON.parse(readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, '')))
    console.log(JSON.stringify(report, null, 2))
    process.exitCode = report.firstGap ? 1 : 0
  } catch (error) {
    console.error(error instanceof TypeError && !error.stack?.includes('Cannot read properties') ? error.message : 'Invalid or unavailable input; no interval calculated.')
    process.exitCode = 2
  }
}
