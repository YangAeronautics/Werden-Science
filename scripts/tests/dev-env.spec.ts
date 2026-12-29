import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import {
  checkDshVersion,
  checkNodeVersion,
  compareVersions,
  parseDshCliVersion,
  parseVersion,
  readEngines,
  satisfiesRange,
} from '../dev-env.mjs'

const REPO_ROOT = resolve(import.meta.dirname, '..', '..')

describe('dev-env semver helpers', () => {
  it('parses release and prerelease versions', () => {
    expect(parseVersion('v24.22.3')).toMatchObject({ major: 24, minor: 22, patch: 3, prerelease: [] })
    expect(parseVersion('0.4.0-rc.1')).toMatchObject({ major: 0, minor: 4, patch: 0, prerelease: ['rc', '1'] })
    expect(parseVersion('not-a-version')).toBeNull()
  })

  it('orders prerelease versions per SemVer', () => {
    expect(compareVersions('0.4.0-alpha.2', '0.4.0-alpha.10')).toBeLessThan(0)
    expect(compareVersions('0.4.0-rc.1', '0.4.0')).toBeLessThan(0)
    expect(compareVersions('0.3.0-rc.5', '0.3.0-rc.4')).toBeGreaterThan(0)
    expect(compareVersions('24.22.3', '24.22.3')).toBe(0)
  })

  it('evaluates the repository engines.node range', () => {
    const range = '^24.22.3 || >=26.13.1'
    expect(satisfiesRange('24.22.3', range)).toBe(true)
    expect(satisfiesRange('24.23.0', range)).toBe(true)
    expect(satisfiesRange('26.13.1', range)).toBe(true)
    expect(satisfiesRange('27.0.0', range)).toBe(true)
    expect(satisfiesRange('24.14.0', range)).toBe(false)
    expect(satisfiesRange('25.0.0', range)).toBe(false)
    expect(satisfiesRange('26.13.0', range)).toBe(false)
  })

  it('evaluates the DSH declared range including prereleases', () => {
    const range = '>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1'
    expect(satisfiesRange('0.3.0-rc.1', range)).toBe(true)
    expect(satisfiesRange('0.3.0-rc.5', range)).toBe(true)
    expect(satisfiesRange('0.3.0', range)).toBe(true)
    expect(satisfiesRange('0.4.0-alpha.1', range)).toBe(true)
    expect(satisfiesRange('0.4.0-alpha.2', range)).toBe(true)
    expect(satisfiesRange('0.4.0-rc.1', range)).toBe(true)
    expect(satisfiesRange('0.4.0-alpha.3', range)).toBe(false)
    expect(satisfiesRange('0.4.0-rc.2', range)).toBe(false)
    expect(satisfiesRange('0.4.0', range)).toBe(false)
    expect(satisfiesRange('0.3.0-alpha.1', range)).toBe(false)
    expect(satisfiesRange('0.2.2-rc.5', range)).toBe(false)
  })

  it('reports actionable check messages for wrong toolchain versions', () => {
    const badNode = checkNodeVersion('24.14.0', '^24.22.3 || >=26.13.1')
    expect(badNode.ok).toBe(false)
    expect(badNode.message).toContain('scripts\\dev-run.cmd')
    expect(checkNodeVersion('24.22.3', '^24.22.3 || >=26.13.1').ok).toBe(true)
    const badDsh = checkDshVersion('0.2.2-rc.5', '>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1')
    expect(badDsh.ok).toBe(false)
    expect(badDsh.message).toContain('DeepSeek Harness Desktop')
    expect(checkDshVersion('0.3.0-rc.5', '>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1').ok).toBe(true)
  })

  it('extracts the version printed by dsh --version', () => {
    expect(parseDshCliVersion('0.3.0-rc.5\n')).toBe('0.3.0-rc.5')
    expect(parseDshCliVersion('warning: something\nv0.3.0-rc.5\n')).toBe('0.3.0-rc.5')
    expect(parseDshCliVersion('no version here')).toBeNull()
  })

  it('reads the single-source engines from the repository', () => {
    const engines = readEngines(REPO_ROOT)
    expect(engines.node).toBe('^24.22.3 || >=26.13.1')
    expect(engines.dsh).toContain('>=0.3.0-rc.1')
    expect(engines.dsh).toBe(engines.rootDsh)
  })
})
