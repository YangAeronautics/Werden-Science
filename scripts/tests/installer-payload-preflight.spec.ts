import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  inspectInstallerSources,
  inspectPayload,
  parseInstallerPayloadPreflightArgs,
  removeArgumentsPassOffline,
  runInstallerPayloadPreflight,
} from '../installer-payload-preflight.mjs'

const tempDirs: string[] = []

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function writeFile(path: string, content = 'x'): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
}

function makePayload(): string {
  const root = makeDir('werden-payload-preflight-')
  writeFile(join(root, 'pnpm-store/v11/index'), 'store')
  writeFile(
    join(root, 'pnpm-cache/v12/metadata/https%3A+registry.npmjs.org/@deepseek-ai/schemastery.jsonl'),
    'schemastery',
  )
  writeFile(
    join(root, 'pnpm-cache/v12/metadata/https%3A+registry.npmjs.org/@werden-science/dsh-science.jsonl'),
    'science',
  )
  writeFile(
    join(root, 'plugins/release-manifest.json'),
    JSON.stringify({
      version: '0.3.0',
      packages: [{ name: '@werden-science/dsh-science', tarball: 'werden-science-dsh-science-0.3.0.tgz' }],
    }),
  )
  writeFile(join(root, 'plugins/werden-science-dsh-science-0.3.0.tgz'), 'tgz')
  writeFile(join(root, 'scripts/Clear-WerdenPayloadLinks.ps1'), 'unlink')
  writeFile(
    join(root, 'scripts/WerdenInstaller.psm1'),
    [
      'function Get-WerdenPluginAddArguments {',
      "  return @('plugin', '--offline', '--store-dir', $StoreDir, '--cache-dir', $CacheDir)",
      '}',
      'function Get-WerdenPluginRemoveArguments {',
      "  $removeArgs = @('plugin', 'remove')",
      "  $removeArgs += @('--store-dir', $StoreDir, '--cache-dir', $CacheDir)",
      '}',
      'function Publish-WerdenOfflineStore {',
      "  Copy-WerdenOfflineTree -From (Join-Path $PayloadRoot 'plugins') -To $paths.PluginDir",
      '}',
    ].join('\n'),
  )
  return root
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('installer payload preflight', () => {
  it('passes a complete payload with cache, unscoped metadata names, and cleanup scripts', () => {
    expect(inspectPayload(makePayload())).toEqual([])
  })

  it('fails when pnpm-cache is missing', () => {
    const root = makePayload()
    rmSync(join(root, 'pnpm-cache'), { recursive: true, force: true })
    expect(inspectPayload(root).some(error => /pnpm-cache is missing/.test(error))).toBe(true)
  })

  it('fails when unpublished metadata uses a scoped filename', () => {
    const root = makePayload()
    rmSync(join(root, 'pnpm-cache/v12/metadata/https%3A+registry.npmjs.org/@werden-science/dsh-science.jsonl'))
    writeFile(
      join(root, 'pnpm-cache/v12/metadata/https%3A+registry.npmjs.org/@werden-science+dsh-science.jsonl'),
      'bad',
    )
    expect(inspectPayload(root).some(error => /missing unpublished metadata/.test(error))).toBe(true)
  })

  it('fails when the payload cleanup script is missing', () => {
    const root = makePayload()
    rmSync(join(root, 'scripts/Clear-WerdenPayloadLinks.ps1'))
    expect(inspectPayload(root).some(error => /Clear-WerdenPayloadLinks/.test(error))).toBe(true)
  })

  it('fails when uninstall remove arguments include --offline', () => {
    const installerRoot = makeDir('werden-installer-src-')
    writeFile(
      join(installerRoot, 'installer/windows/scripts/WerdenInstaller.psm1'),
      [
        'function Get-WerdenPluginAddArguments { return @("--cache-dir") }',
        'function Get-WerdenPluginRemoveArguments {',
        "  return @('plugin', 'remove', '--offline')",
        '}',
        'function Publish-WerdenOfflineStore { $paths.PluginDir; "offline" }',
      ].join('\n'),
    )
    writeFile(join(installerRoot, 'installer/windows/scripts/Clear-WerdenPayloadLinks.ps1'), 'unlink')
    writeFile(join(installerRoot, 'installer/windows/scripts/Install-WerdenScience.ps1'), 'Publish-WerdenOfflineStore')
    writeFile(join(installerRoot, 'installer/windows/scripts/Uninstall-WerdenScience.ps1'), 'remove --offline')
    const errors = inspectInstallerSources(installerRoot)
    expect(errors.some(error => /must not pass --offline/.test(error))).toBe(true)
  })

  it('requires --payload', () => {
    expect(runInstallerPayloadPreflight({}).some(error => /--payload/.test(error))).toBe(true)
  })

  it('fails when a listed plugin tarball is missing', () => {
    const root = makePayload()
    rmSync(join(root, 'plugins/werden-science-dsh-science-0.3.0.tgz'))
    expect(inspectPayload(root).some(error => /plugin tarball missing/.test(error))).toBe(true)
  })

  it('fails when install or uninstall scripts are missing', () => {
    const installerRoot = makeDir('werden-installer-src-')
    writeFile(
      join(installerRoot, 'installer/windows/scripts/WerdenInstaller.psm1'),
      [
        'function Get-WerdenPluginAddArguments { return @("--cache-dir") }',
        'function Get-WerdenPluginRemoveArguments { return @("plugin", "remove") }',
        'function Publish-WerdenOfflineStore { $paths.PluginDir; "offline" }',
      ].join('\n'),
    )
    writeFile(join(installerRoot, 'installer/windows/scripts/Clear-WerdenPayloadLinks.ps1'), 'unlink')
    const errors = inspectInstallerSources(installerRoot)
    expect(errors.some(error => /missing install script/.test(error))).toBe(true)
    expect(errors.some(error => /missing uninstall script/.test(error))).toBe(true)
  })

  it('does not treat a later comment about --offline as a remove argument', () => {
    const moduleText = [
      'function Get-WerdenPluginAddArguments { return @("--cache-dir", "--offline") }',
      'function Get-WerdenPluginRemoveArguments {',
      "  $removeArgs = @('plugin', 'remove')",
      '  # pnpm remove rejects --offline; store-dir/cache-dir keep the persisted store.',
      '  $removeArgs += @("--store-dir", $StoreDir, "--cache-dir", $CacheDir)',
      '}',
      'function Publish-WerdenOfflineStore { Copy-Item plugins $paths.PluginDir }',
    ].join('\n')
    expect(removeArgumentsPassOffline(moduleText)).toBe(false)
    const installerRoot = makeDir('werden-installer-src-')
    writeFile(join(installerRoot, 'installer/windows/scripts/WerdenInstaller.psm1'), moduleText)
    writeFile(join(installerRoot, 'installer/windows/scripts/Clear-WerdenPayloadLinks.ps1'), 'unlink')
    writeFile(join(installerRoot, 'installer/windows/scripts/Install-WerdenScience.ps1'), 'Publish-WerdenOfflineStore')
    writeFile(join(installerRoot, 'installer/windows/scripts/Uninstall-WerdenScience.ps1'), 'plugin remove')
    expect(inspectInstallerSources(installerRoot)).toEqual([])
  })

  it('accepts the pnpm-forwarded -- separator', () => {
    expect(parseInstallerPayloadPreflightArgs(['--', '--payload', 'payload-dir', '--json'])).toMatchObject({
      payload: 'payload-dir',
      json: true,
    })
  })

  it('fails when payload add arguments omit --cache-dir', () => {
    const root = makePayload()
    writeFile(
      join(root, 'scripts/WerdenInstaller.psm1'),
      [
        'function Get-WerdenPluginAddArguments { return @("plugin", "add", "--offline") }',
        'function Get-WerdenPluginRemoveArguments { return @("plugin", "remove") }',
        'function Publish-WerdenOfflineStore { $paths.PluginDir; "offline" }',
      ].join('\n'),
    )
    expect(inspectPayload(root).some(error => /--cache-dir/.test(error))).toBe(true)
  })
})
