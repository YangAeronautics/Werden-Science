import { describe, expect, it } from 'vitest'
import semver from 'semver'
import {
  DSH_BUILD_BASELINE,
  DSH_DECLARED_RANGE,
  DSH_OUTSIDE_RANGE_NOTICE,
  DSH_UNVERIFIED_NOTICE,
  DSH_VERIFIED_LABEL,
  DSH_VERIFIED_RANGE,
  DSH_VERIFIED_VERSIONS,
  type DshCompatibilityInfo,
  type DshCompatibilityStatus,
} from '../src/dsh-compatibility.ts'

describe('DSH compatibility canonical facts (strategy B)', () => {
  it('keeps the verified versions, label and build baseline consistent with the declared range', () => {
    const first = DSH_VERIFIED_VERSIONS[0]!
    const last = DSH_VERIFIED_VERSIONS[DSH_VERIFIED_VERSIONS.length - 1]!
    expect(DSH_VERIFIED_VERSIONS).toContain(DSH_BUILD_BASELINE)
    expect(DSH_VERIFIED_LABEL).toContain(first)
    expect(DSH_VERIFIED_LABEL).toContain(last)
    expect(DSH_VERIFIED_RANGE).toContain(first)
    expect(DSH_VERIFIED_RANGE).toContain(last)
    expect(DSH_DECLARED_RANGE).not.toBe(DSH_VERIFIED_RANGE)
    expect(semver.satisfies('0.4.0-rc.1', DSH_DECLARED_RANGE, { includePrerelease: true })).toBe(true)
    expect(semver.satisfies('0.4.0-alpha.1', DSH_DECLARED_RANGE, { includePrerelease: true })).toBe(true)
    expect(semver.satisfies('0.4.0-alpha.2', DSH_DECLARED_RANGE, { includePrerelease: true })).toBe(true)
    expect(semver.satisfies('0.4.0-alpha.3', DSH_DECLARED_RANGE, { includePrerelease: true })).toBe(false)
    expect(DSH_VERIFIED_VERSIONS).toEqual([
      '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5',
      '0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1',
    ])
    expect(DSH_VERIFIED_VERSIONS).not.toContain('0.4.0-alpha.3')
    expect(semver.satisfies('0.4.0-alpha.3', DSH_VERIFIED_RANGE, { includePrerelease: true })).toBe(false)
    expect(DSH_VERIFIED_VERSIONS.length).toBeGreaterThanOrEqual(1)
    expect(new Set(DSH_VERIFIED_VERSIONS).size).toBe(DSH_VERIFIED_VERSIONS.length)
  })

  it('defines distinct user-facing notices and the four diagnostics statuses', () => {
    expect(DSH_UNVERIFIED_NOTICE.length).toBeGreaterThan(0)
    expect(DSH_OUTSIDE_RANGE_NOTICE.length).toBeGreaterThan(0)
    expect(DSH_OUTSIDE_RANGE_NOTICE).not.toBe(DSH_UNVERIFIED_NOTICE)
    const statuses: readonly DshCompatibilityStatus[] = ['verified', 'unverified', 'outside', 'unknown']
    expect(new Set(statuses).size).toBe(4)
    const sample: DshCompatibilityInfo = {
      status: 'unknown',
      version: null,
      declaredRange: DSH_DECLARED_RANGE,
      verifiedRange: DSH_VERIFIED_RANGE,
      verifiedLabel: DSH_VERIFIED_LABEL,
      verifiedVersions: DSH_VERIFIED_VERSIONS,
      buildBaseline: DSH_BUILD_BASELINE,
      notice: null,
    }
    expect(sample.verifiedVersions).toBe(DSH_VERIFIED_VERSIONS)
  })
})
