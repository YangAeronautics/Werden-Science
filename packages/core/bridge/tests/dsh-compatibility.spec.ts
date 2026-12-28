import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DSH_BUILD_BASELINE,
  DSH_DECLARED_RANGE,
  DSH_OUTSIDE_RANGE_NOTICE,
  DSH_UNVERIFIED_NOTICE,
  DSH_VERIFIED_LABEL,
  DSH_VERIFIED_RANGE,
  DSH_VERIFIED_VERSIONS,
} from '@werden-science/dsh-contracts'
import { detectDshVersion, dshCompatibilityCheck, resolveDshCompatibility } from '../src/dsh-compatibility.ts'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function makePrefix(manifestDir: string, name: string, version: string, extra: Record<string, unknown> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'werden-dsh-version-'))
  tempDirs.push(root)
  const dir = join(root, manifestDir)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version, ...extra }), 'utf8')
  return root
}

describe('DSH compatibility classification (strategy B)', () => {
  it('treats every verified release as verified with no warning', () => {
    for (const version of DSH_VERIFIED_VERSIONS) {
      const info = resolveDshCompatibility(version)
      expect(info, version).toMatchObject({
        status: 'verified',
        version,
        notice: null,
        declaredRange: DSH_DECLARED_RANGE,
        verifiedRange: DSH_VERIFIED_RANGE,
        verifiedLabel: DSH_VERIFIED_LABEL,
        buildBaseline: DSH_BUILD_BASELINE,
      })
      const row = dshCompatibilityCheck(info)
      expect(row).toMatchObject({ id: 'dsh', status: 'ready', summary: `DSH ${version}（已验证）` })
      expect(row.detail).not.toContain('尚未经过我们验证')
      expect(row.details).toEqual(expect.arrayContaining([
        `当前 DSH 版本：${version}`,
        `已验证范围：${DSH_VERIFIED_LABEL}（${DSH_VERIFIED_RANGE}）`,
        `声明兼容范围：${DSH_DECLARED_RANGE}`,
      ]))
    }
  })

  it('allows declared-but-unverified versions such as 0.3.0, 0.4.0-alpha.1 and 0.4.0-rc.1 with a non-blocking notice', () => {
    for (const version of ['0.3.0', '0.3.1-rc.1', '0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1']) {
      const info = resolveDshCompatibility(version)
      expect(info, version).toMatchObject({
        status: 'unverified',
        version,
        notice: DSH_UNVERIFIED_NOTICE,
        verifiedLabel: DSH_VERIFIED_LABEL,
      })
      const row = dshCompatibilityCheck(info)
      expect(row, version).toMatchObject({
        id: 'dsh',
        status: 'missing',
        summary: `DSH ${version}（未验证，可继续使用）`,
        detail: expect.stringContaining(DSH_UNVERIFIED_NOTICE),
      })
      expect(row.details).toEqual(expect.arrayContaining([
        `当前 DSH 版本：${version}`,
        `已验证范围：${DSH_VERIFIED_LABEL}（${DSH_VERIFIED_RANGE}）`,
      ]))
    }
  })

  it('classifies versions outside the declared range (unverified 0.4.0-alpha.3, 0.4.0, older prereleases) as outside', () => {
    for (const version of ['0.4.0-alpha.3', '0.4.0', '0.2.2-rc.5', '0.3.0-alpha.1']) {
      const info = resolveDshCompatibility(version)
      expect(info, version).toMatchObject({ status: 'outside', version, notice: DSH_OUTSIDE_RANGE_NOTICE })
      const row = dshCompatibilityCheck(info)
      expect(row).toMatchObject({ status: 'failed', summary: `DSH ${version}（超出声明范围）` })
      expect(row.detail).toContain(DSH_OUTSIDE_RANGE_NOTICE)
      expect(row.details).toEqual(expect.arrayContaining([`当前 DSH 版本：${version}`]))
    }
  })

  it('reports unknown when the host version cannot be read or is not SemVer, without inventing a warning', () => {
    for (const version of [null, undefined, '', 'not-a-version']) {
      const info = resolveDshCompatibility(version)
      expect(info).toMatchObject({ status: 'unknown', version: null, notice: null, verifiedLabel: DSH_VERIFIED_LABEL })
      const row = dshCompatibilityCheck(info)
      expect(row).toMatchObject({ id: 'dsh', status: 'missing', summary: '无法读取当前 DSH 版本' })
      expect(row.details).toEqual(expect.arrayContaining([
        '当前 DSH 版本：未知（无法读取宿主版本）',
        `已验证范围：${DSH_VERIFIED_LABEL}（${DSH_VERIFIED_RANGE}）`,
      ]))
    }
  })
})

describe('DSH host version detection', () => {
  it('honors the explicit WERDEN_DSH_VERSION override and ignores invalid overrides', () => {
    expect(detectDshVersion({ env: { WERDEN_DSH_VERSION: '0.3.0-rc.5' }, argv1: null })).toMatchObject({
      version: '0.3.0-rc.5',
      source: 'env:WERDEN_DSH_VERSION',
    })
    expect(detectDshVersion({ env: { WERDEN_DSH_VERSION: 'garbage' }, argv1: null })).toMatchObject({
      version: null,
      source: 'env:WERDEN_DSH_VERSION',
    })
  })

  it('resolves @deepseek-ai/dsh-app-boot or @deepseek-ai/dsh from the module anchor', () => {
    const root = makePrefix(join('node_modules', '@deepseek-ai', 'dsh-app-boot'), '@deepseek-ai/dsh-app-boot', '0.3.0-rc.4')
    const detected = detectDshVersion({ env: {}, argv1: null, moduleUrl: pathToFileURL(join(root, 'plugin-entry.mjs')).href })
    expect(detected.version).toBe('0.3.0-rc.4')
    expect(detected.source).toContain('dsh-app-boot')
  })

  it('falls back to resolving/walking up from the CLI entry (process.argv[1])', () => {
    const root = makePrefix(join('node_modules', '@deepseek-ai', 'dsh'), '@deepseek-ai/dsh', '0.3.0-rc.5')
    const cliEntry = join(root, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
    const detected = detectDshVersion({ env: {}, argv1: cliEntry, moduleUrl: pathToFileURL(join(tmpdir(), 'unrelated-module.mjs')).href })
    expect(detected.version).toBe('0.3.0-rc.5')
    expect(detected.source).toBeTruthy()
  })

  it('returns unknown when no DSH install can be located and ignores unrelated package manifests', () => {
    const root = makePrefix('vendor/not-dsh', '@example/not-dsh', '0.3.0-rc.4')
    const detected = detectDshVersion({
      env: {},
      argv1: join(root, 'vendor', 'not-dsh', 'lib', 'bin.js'),
      moduleUrl: pathToFileURL(join(root, 'plugin-entry.mjs')).href,
    })
    expect(detected).toEqual({ version: null, source: null })
  })
})
