/**
 * Release version rules shared with scripts/release-version.mjs.
 *
 * Stable: X.Y.Z; Next: X.Y.Z-next.YYYYMMDD[.N]. Legacy -rN distribution tags are deliberately not automatic-update
 * versions. Kept dependency-free so the updater can run inside the bridge bundle.
 */

const STABLE_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const NEXT_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-next\.(\d{8})(?:\.(\d+))?$/

export interface NextVersionParts {
  readonly major: number
  readonly minor: number
  readonly patch: number
  readonly date: string
  readonly build: number
  readonly hasBuildSuffix: boolean
}

export function isValidDateStamp(value: string): boolean {
  if (!/^\d{8}$/.test(value)) return false
  const year = Number.parseInt(value.slice(0, 4), 10)
  const month = Number.parseInt(value.slice(4, 6), 10)
  const day = Number.parseInt(value.slice(6, 8), 10)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function isValidStableVersion(value: string): boolean {
  return typeof value === 'string' && STABLE_RE.test(value)
}

export function parseNextVersion(value: string): NextVersionParts | null {
  if (typeof value !== 'string') return null
  const match = NEXT_RE.exec(value)
  if (!match) return null
  const date = match[4]!
  if (!isValidDateStamp(date)) return null
  const build = match[5] === undefined ? 0 : Number.parseInt(match[5], 10)
  if (!Number.isSafeInteger(build) || build < 0) return null
  return {
    major: Number.parseInt(match[1]!, 10),
    minor: Number.parseInt(match[2]!, 10),
    patch: Number.parseInt(match[3]!, 10),
    date,
    build,
    hasBuildSuffix: match[5] !== undefined,
  }
}

export function isValidNextVersion(value: string): boolean {
  return parseNextVersion(value) !== null
}

export function isValidReleaseVersion(value: string): boolean {
  return isValidStableVersion(value) || isValidNextVersion(value)
}

export function isPrereleaseVersion(value: string): boolean {
  return isValidNextVersion(value)
}

/** Parse a release tag strictly: the leading `v` is part of the tag contract. */
export function parseReleaseTag(tag: string): { version: string; prerelease: boolean } | null {
  if (typeof tag !== 'string' || !tag.startsWith('v')) return null
  const version = tag.slice(1)
  if (!isValidReleaseVersion(version)) return null
  return { version, prerelease: isPrereleaseVersion(version) }
}

function partsOf(value: string) {
  const next = parseNextVersion(value)
  if (next !== null) return next
  const match = STABLE_RE.exec(value)
  if (!match) throw new Error(`Invalid release version: ${String(value)}`)
  return {
    major: Number.parseInt(match[1]!, 10),
    minor: Number.parseInt(match[2]!, 10),
    patch: Number.parseInt(match[3]!, 10),
    date: null as string | null,
    build: 0,
    hasBuildSuffix: false,
  }
}

/** SemVer ordering matching scripts/release-version.mjs. Throws on invalid versions. */
export function compareReleaseVersions(left: string, right: string): number {
  const a = partsOf(left)
  const b = partsOf(right)
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1
  }
  if (a.date === null && b.date === null) return 0
  if (a.date === null) return 1
  if (b.date === null) return -1
  if (a.date !== b.date) return a.date > b.date ? 1 : -1
  if (a.hasBuildSuffix !== b.hasBuildSuffix) return a.hasBuildSuffix ? 1 : -1
  if (a.build !== b.build) return a.build > b.build ? 1 : -1
  return 0
}

export function isStrictlyNewerReleaseVersion(candidate: string, current: string): boolean {
  if (!isValidReleaseVersion(candidate) || !isValidReleaseVersion(current)) return false
  return compareReleaseVersions(candidate, current) > 0
}
