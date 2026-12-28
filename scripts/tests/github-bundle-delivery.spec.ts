import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assertSourceGit,
  checkCalcPatch,
  checkInternalBundle,
  validateAssetPaths,
  validateCompatRange,
  validateHostRanges,
  validateReleaseVersion,
} from '../github-bundle-delivery.mjs'

const RANGE = '>=0.3.0-rc.1 <0.4.0-0'
const BASELINE = '0.3.0-rc.4'
const release = { dsh: RANGE }
const tempDirs: string[] = []
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function hostPkg() {
  return {
    name: '@werden-science/dsh-account',
    engines: { dsh: RANGE },
    dependencies: {},
    peerDependencies: { '@deepseek-ai/cordis': '~4.2.1', '@deepseek-ai/dsh-credentials': RANGE },
    devDependencies: {
      '@deepseek-ai/cordis': '~4.2.1',
      '@deepseek-ai/dsh-credentials': BASELINE,
      '@deepseek-ai/dsh-scope': BASELINE,
    },
  }
}

describe('github-bundle-delivery strategy B', () => {
  it('accepts stable and Next release versions while rejecting non-canonical or build metadata', () => {
    expect(validateReleaseVersion('0.1.0')).toBe(true)
    expect(validateReleaseVersion('0.2.0')).toBe(true)
    expect(validateReleaseVersion('0.2.0-next.20261226')).toBe(true)
    expect(validateReleaseVersion('0.2.0-next.20261226.1')).toBe(true)
    expect(() => validateReleaseVersion('v0.2.0')).toThrow(/invalid release version/)
    expect(() => validateReleaseVersion('0.2.0+build')).toThrow(/invalid release version/)
    expect(() => validateReleaseVersion(' 0.2.0')).toThrow(/invalid release version/)
  })
  it('validates bounded declared ranges that cover the exact compile baseline', () => {
    expect(validateCompatRange(RANGE, BASELINE)).toBe(true)
    expect(validateCompatRange(RANGE, '0.3.0-rc.1')).toBe(true)
    expect(validateCompatRange('>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1', BASELINE)).toBe(true)
    expect(() => validateCompatRange('0.3.0-rc.4', BASELINE)).toThrow(/explicit/)
    expect(() => validateCompatRange('>=0.3.0-rc.1', BASELINE)).toThrow(/upper bound/)
    expect(() => validateCompatRange('>=0.3.0-rc.1 <0.4.0-0 || >=1.0.0', BASELINE)).toThrow(/explicit bounded|lower and upper/)
    expect(() => validateCompatRange(RANGE, '0.4.0-rc.1')).toThrow(/baseline outside/)
    expect(() => validateCompatRange(RANGE, '0.3.0-rc.4+build')).toThrow(/invalid compile/)
  })

  it('accepts peer=declared range with dev=exact compile baseline', () => {
    expect(validateHostRanges(hostPkg(), release, BASELINE)).toBe(true)
    const pure = hostPkg()
    pure.peerDependencies = { '@deepseek-ai/cordis': '~4.2.1' }
    pure.devDependencies = { '@deepseek-ai/cordis': '~4.2.1', '@deepseek-ai/dsh-scope': BASELINE }
    expect(validateHostRanges(pure, release, BASELINE)).toBe(true)
  })

  it('rejects the retired mirror-dev range and any non-baseline host dev dependency', () => {
    const mirrored = hostPkg()
    mirrored.devDependencies['@deepseek-ai/dsh-credentials'] = RANGE
    expect(() => validateHostRanges(mirrored, release, BASELINE)).toThrow(/wrong host dev baseline/)

    const missing = hostPkg()
    delete missing.devDependencies['@deepseek-ai/dsh-credentials']
    expect(() => validateHostRanges(missing, release, BASELINE)).toThrow(/wrong host dev baseline/)

    const pureWidened = hostPkg()
    pureWidened.devDependencies['@deepseek-ai/dsh-scope'] = RANGE
    expect(() => validateHostRanges(pureWidened, release, BASELINE)).toThrow(/wrong host dev baseline/)
  })

  it('rejects invalid engines/peer ranges and host runtime dependencies', () => {
    const exactEngines = hostPkg()
    exactEngines.engines.dsh = BASELINE
    expect(() => validateHostRanges(exactEngines, release, BASELINE)).toThrow(/wrong candidate engines/)

    const exactPeer = hostPkg()
    exactPeer.peerDependencies['@deepseek-ai/dsh-credentials'] = BASELINE
    expect(() => validateHostRanges(exactPeer, release, BASELINE)).toThrow(/explicit|wrong host peer range/)

    const unboundedPeer = hostPkg()
    unboundedPeer.peerDependencies['@deepseek-ai/dsh-credentials'] = '>=0.3.0-rc.1'
    expect(() => validateHostRanges(unboundedPeer, release, BASELINE)).toThrow(/upper bound/)

    const runtimeHost = hostPkg()
    runtimeHost.dependencies = { '@deepseek-ai/dsh-credentials': BASELINE }
    expect(() => validateHostRanges(runtimeHost, release, BASELINE)).toThrow(/host package in runtime dependencies/)
  })

  it('keeps wildcard export validation for jose-style subpath maps', () => {
    const pkg = {
      name: 'jose',
      exports: {
        './jws/*': { types: './dist/types/jws/*.d.ts', default: './dist/webapi/jws/*.js' },
      },
    }
    const files = new Set([
      'dist/types/jws/flattened/module.d.ts',
      'dist/webapi/jws/flattened/module.js',
    ])
    expect(() => validateAssetPaths(pkg, files)).not.toThrow()
    expect(() => validateAssetPaths(pkg, new Set(['dist/types/jws/flattened/module.d.ts']))).toThrow(/missing export/)
  })

  it('allows the science entry bundle and a standalone calc bundle, and rejects any other second bundle', () => {
    const calcPatch = "- insert:\n    - id: werden-calc\n      name: '@werden-science/dsh-calc'\n"
    expect(() => checkCalcPatch(calcPatch)).not.toThrow()
    expect(() => checkInternalBundle({
      name: '@werden-science/dsh-calc',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }, calcPatch)).not.toThrow()
    expect(() => checkInternalBundle({ name: '@werden-science/dsh-workspace' }, undefined)).not.toThrow()
    expect(() => checkInternalBundle({
      name: '@werden-science/dsh-workspace',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }, "- insert:\n    - id: werden-workspace\n      name: '@werden-science/dsh-workspace'\n")).toThrow(/unexpected second bundle/)
    expect(() => checkInternalBundle({
      name: '@werden-science/dsh-calc',
    }, calcPatch)).toThrow(/invalid calc bundle patch path/)
    expect(() => checkCalcPatch("- insert:\n    - id: other\n      name: '@werden-science/dsh-calc'\n")).toThrow(/werden-calc/)
  })

  it('requires a clean source git HEAD matching --source-commit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'werden-bundle-source-git-'))
    tempDirs.push(dir)
    execFileSync('git', ['init', '-q'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Fixture'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'fixture@example.invalid'], { cwd: dir })
    writeFileSync(join(dir, 'README.md'), 'fixture\n')
    execFileSync('git', ['add', 'README.md'], { cwd: dir })
    execFileSync('git', ['commit', '-q', '-m', 'fixture'], { cwd: dir })
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim()
    expect(assertSourceGit(dir, head)).toBe(true)
    expect(() => assertSourceGit(dir, 'f'.repeat(40))).toThrow(/HEAD does not match/)
    mkdirSync(join(dir, 'tmp'), { recursive: true })
    writeFileSync(join(dir, 'dirty.txt'), 'dirty\n')
    expect(() => assertSourceGit(dir, head)).toThrow(/dirty/)
  }, 30000)
})
