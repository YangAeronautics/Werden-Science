import { describe, expect, it } from 'vitest'
import {
  compareReleaseVersions,
  isPrereleaseVersion,
  isStrictlyNewerReleaseVersion,
  isValidNextVersion,
  isValidReleaseVersion,
  isValidStableVersion,
  parseNextVersion,
  parseReleaseTag,
} from '../src/updater-version.ts'
import { isCandidateEligible } from '../src/updater-model.ts'

describe('updater release version rules (aligned with scripts/release-version.mjs)', () => {
  it('accepts strict stable and dated Next versions and rejects legacy -rN tags', () => {
    expect(isValidStableVersion('0.2.0')).toBe(true)
    expect(isValidStableVersion('1.20.30')).toBe(true)
    expect(isValidStableVersion('01.2.0')).toBe(false)
    expect(isValidStableVersion('v0.2.0')).toBe(false)
    expect(isValidStableVersion('0.2')).toBe(false)

    expect(isValidNextVersion('0.2.0-next.20261225')).toBe(true)
    expect(isValidNextVersion('0.2.0-next.20261225.2')).toBe(true)
    expect(isValidNextVersion('0.2.0-next.20260230')).toBe(false)
    expect(isValidNextVersion('0.2.0-next.2026122')).toBe(false)
    expect(isValidNextVersion('0.2.0-r5')).toBe(false)

    expect(isValidReleaseVersion('0.2.0')).toBe(true)
    expect(isValidReleaseVersion('0.2.0-next.20261225.1')).toBe(true)
    expect(isValidReleaseVersion('0.2.0-r5')).toBe(false)
    expect(isValidReleaseVersion('0.2.0-alpha.1')).toBe(false)
  })

  it('parses release tags strictly with the leading v and marks prereleases', () => {
    expect(parseReleaseTag('v0.2.0')).toEqual({ version: '0.2.0', prerelease: false })
    expect(parseReleaseTag('v0.2.0-next.20261225.2')).toEqual({
      version: '0.2.0-next.20261225.2',
      prerelease: true,
    })
    expect(parseReleaseTag('0.2.0')).toBeNull()
    expect(parseReleaseTag('v0.1.0-r5')).toBeNull()
    expect(parseReleaseTag('v0.2.0-next.20261301')).toBeNull()
    expect(isPrereleaseVersion('0.2.0-next.20261225')).toBe(true)
    expect(isPrereleaseVersion('0.2.0')).toBe(false)
    expect(parseNextVersion('0.2.0-next.20261225.10')).toMatchObject({ date: '20261225', build: 10, hasBuildSuffix: true })
  })

  it('orders stable > its next prerelease, by date then build suffix, matching the release policy', () => {
    expect(compareReleaseVersions('0.2.0', '0.2.0-next.20261225')).toBe(1)
    expect(compareReleaseVersions('0.2.0-next.20261225', '0.2.0')).toBe(-1)
    expect(compareReleaseVersions('0.2.0-next.20261226', '0.2.0-next.20261225.9')).toBe(1)
    expect(compareReleaseVersions('0.2.0-next.20261225.1', '0.2.0-next.20261225')).toBe(1)
    expect(compareReleaseVersions('0.2.0-next.20261225.2', '0.2.0-next.20261225.10')).toBe(-1)
    expect(compareReleaseVersions('0.2.0-next.20261225', '0.2.0-next.20261225')).toBe(0)
    expect(compareReleaseVersions('0.3.0-next.20261201', '0.2.0')).toBe(1)
    expect(isStrictlyNewerReleaseVersion('0.2.0', '0.1.0')).toBe(true)
    expect(isStrictlyNewerReleaseVersion('0.2.0', '0.2.0')).toBe(false)
    expect(isStrictlyNewerReleaseVersion('0.1.0', '0.2.0')).toBe(false)
    expect(isStrictlyNewerReleaseVersion('0.2.0-r5', '0.1.0')).toBe(false)
  })
})

describe('updater channel eligibility', () => {
  it('Stable rejects prereleases and never downgrades; Next accepts newer Next and stable promotion', () => {
    expect(isCandidateEligible('0.1.0', '0.2.0', 'stable')).toBe(true)
    expect(isCandidateEligible('0.1.0', '0.2.0-next.20261225', 'stable')).toBe(false)
    expect(isCandidateEligible('0.2.0', '0.2.0', 'stable')).toBe(false)
    expect(isCandidateEligible('0.2.0', '0.1.0', 'stable')).toBe(false)

    expect(isCandidateEligible('0.1.0', '0.2.0-next.20261225', 'next')).toBe(true)
    expect(isCandidateEligible('0.2.0-next.20261225', '0.2.0-next.20261226', 'next')).toBe(true)
    expect(isCandidateEligible('0.2.0-next.20261225', '0.2.0', 'next')).toBe(true)
    expect(isCandidateEligible('0.2.0', '0.2.0-next.20261225', 'next')).toBe(false)
    expect(isCandidateEligible('0.2.0', '0.1.0-next.20261225', 'next')).toBe(false)
    expect(isCandidateEligible('0.2.0-next.20261225', '0.1.0', 'stable')).toBe(false)
    expect(isCandidateEligible('0.2.0-next.20261225', '0.2.0', 'stable')).toBe(true)
    expect(isCandidateEligible('0.1.0', '0.2.0-r5', 'next')).toBe(false)
  })
})
