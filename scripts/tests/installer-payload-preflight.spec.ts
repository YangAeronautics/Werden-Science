import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  inspectInstallerSources,
  inspectPayload,
  parseInstallerPayloadPreflightArgs,
  removeArgumentsPassOffline,
  runInstallerPayloadPreflight,
} from '../installer-payload-preflight.mjs'

const REPO = resolve(import.meta.dirname, '../..')
const BUNDLE = 'werden-science-bundle-0.3.1.tgz'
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

function sha(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function makePayload(): string {
  const root = makeDir('werden-payload-preflight-')
  writeFile(join(root, 'plugins/release-manifest.json'), JSON.stringify({ version: '0.3.1', packages: [] }))
  writeFile(join(root, 'plugins', BUNDLE), 'bundle')
  writeFile(join(root, 'plugins/SHA256SUMS'), `${sha(join(root, 'plugins', BUNDLE))}  ${BUNDLE}\n`)
  cpSync(join(REPO, 'installer/windows/scripts'), join(root, 'scripts'), { recursive: true })
  const files = ['plugins/release-manifest.json', `plugins/${BUNDLE}`, 'plugins/SHA256SUMS'].map(path => ({
    path,
    sha256: sha(join(root, path)),
    bytes: statSync(join(root, path)).size,
  }))
  writeFile(join(root, 'payload-manifest.json'), `\uFEFF${JSON.stringify({ pluginVersion: '0.3.1', files })}`)
  return root
}

function makeSource(): string {
  const root = makeDir('werden-installer-src-')
  cpSync(join(REPO, 'installer/windows/scripts'), join(root, 'installer/windows/scripts'), { recursive: true })
  return root
}

function edit(path: string, from: string | RegExp, to: string): void {
  writeFileSync(path, readFileSync(path, 'utf8').replace(from, to), 'utf8')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('installer payload preflight', () => {
  it('passes a payload with one verified plugin bundle and the repository installer scripts', () => {
    expect(inspectPayload(makePayload())).toEqual([])
    expect(inspectInstallerSources(REPO)).toEqual([])
  })

  it('rejects a legacy private pnpm store in the payload', () => {
    const root = makePayload()
    writeFile(join(root, 'pnpm-store/v11/index'))
    expect(inspectPayload(root).some(error => /must not ship pnpm-store/.test(error))).toBe(true)
  })

  it('fails when the plugin bundle is missing or altered', () => {
    const root = makePayload()
    writeFile(join(root, 'plugins', BUNDLE), 'changed')
    const altered = inspectPayload(root)
    expect(altered.some(error => /does not match SHA256SUMS/.test(error))).toBe(true)
    expect(altered.some(error => /does not match payload-manifest.json/.test(error))).toBe(true)
    rmSync(join(root, 'plugins', BUNDLE))
    expect(inspectPayload(root).some(error => /plugin bundle missing/.test(error))).toBe(true)
  })

  it('rejects per-package tarballs next to the bundle', () => {
    const root = makePayload()
    writeFile(join(root, 'plugins/werden-science-dsh-science-0.3.1.tgz'))
    expect(inspectPayload(root).some(error => /unexpected tarballs/.test(error))).toBe(true)
  })

  it('fails when the payload cleanup script is missing', () => {
    const root = makePayload()
    rmSync(join(root, 'scripts/Clear-WerdenPayloadLinks.ps1'))
    expect(inspectPayload(root).some(error => /Clear-WerdenPayloadLinks/.test(error))).toBe(true)
  })

  it('fails when plugin add pins a private store', () => {
    const root = makeSource()
    edit(join(root, 'installer/windows/scripts/WerdenInstaller.psm1'), "'add', $spec)", "'add', $spec, '--store-dir', 'x')")
    expect(inspectInstallerSources(root).some(error => /default pnpm store/.test(error))).toBe(true)
  })

  it('fails when install does not record the archive source', () => {
    const root = makeSource()
    edit(join(root, 'installer/windows/scripts/Install-WerdenScience.ps1'), /Set-WerdenPluginArchiveSource/g, 'Skip-Source')
    expect(inspectInstallerSources(root).some(error => /must call Set-WerdenPluginArchiveSource/.test(error))).toBe(true)
  })

  it('fails when uninstall passes --offline or skips legacy profiles', () => {
    const root = makeSource()
    writeFile(join(root, 'installer/windows/scripts/Uninstall-WerdenScience.ps1'), 'plugin remove --offline')
    const errors = inspectInstallerSources(root)
    expect(errors.some(error => /must not pass --offline/.test(error))).toBe(true)
    expect(errors.some(error => /earlier installers/.test(error))).toBe(true)
  })

  it('does not treat a comment about --offline as a remove argument', () => {
    const moduleText = [
      'function Get-WerdenPluginRemoveArguments {',
      '  # pnpm remove rejects --offline',
      "  return @('plugin', 'remove')",
      '}',
    ].join('\n')
    expect(removeArgumentsPassOffline(moduleText)).toBe(false)
  })

  it('requires --payload', () => {
    expect(runInstallerPayloadPreflight({}).some(error => /--payload/.test(error))).toBe(true)
  })

  it('accepts the pnpm-forwarded -- separator', () => {
    expect(parseInstallerPayloadPreflightArgs(['--', '--payload', 'payload-dir', '--json'])).toMatchObject({
      payload: 'payload-dir',
      json: true,
    })
  })
})
