import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collectInstallReceipt,
  collectUninstallReceipt,
  listDesktopProcesses,
  parseQaInstallerReceiptArgs,
} from '../qa-installer-receipt.mjs'

const tempDirs: string[] = []

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function makeInstallFixture() {
  const root = mkdtempSync(join(tmpdir(), 'werden-qa-receipt-'))
  tempDirs.push(root)
  const localAppData = join(root, 'local')
  const userProfile = join(root, 'user')
  const tgz = join(localAppData, 'WerdenScience/Installer/offline/plugins/werden-science-dsh-science-0.3.0.tgz')
  const exe = join(root, 'WerdenScienceSetup-0.3.0.exe')
  writeFile(join(localAppData, 'WerdenScience/Installer/offline/pnpm-store/ok'), 'store')
  writeFile(join(localAppData, 'WerdenScience/Installer/offline/pnpm-cache/ok'), 'cache')
  writeFile(tgz, 'tgz')
  writeFile(exe, 'exe')
  return { root, localAppData, userProfile, tgz, exe }
}

describe('QA installer receipts', () => {
  it('fails when the persisted file: tarball is missing after payload cleanup', () => {
    const { localAppData, userProfile, exe } = makeInstallFixture()
    writeFile(
      join(userProfile, '.dsh/profiles/desktop/package.json'),
      JSON.stringify({
        dependencies: {
          '@werden-science/dsh-science': 'file:C:/missing/payload/run/plugins/werden-science-dsh-science-0.3.0.tgz',
        },
      }),
    )
    const receipt = collectInstallReceipt({
      localAppData,
      userProfile,
      pluginVersion: '0.3.0',
      exe,
    })
    expect(receipt.scienceFileExists).toBe(false)
    expect(receipt.pass).toBe(false)
  })

  it('passes when the profile file: spec points at the persisted offline plugin tarball', () => {
    const { localAppData, userProfile, tgz, exe } = makeInstallFixture()
    writeFile(
      join(userProfile, '.dsh/profiles/desktop/package.json'),
      JSON.stringify({
        dependencies: {
          '@werden-science/dsh-science': `file:${tgz.replaceAll('\\', '/')}`,
        },
      }),
    )
    const receipt = collectInstallReceipt({
      localAppData,
      userProfile,
      pluginVersion: '0.3.0',
      exe,
    })
    expect(receipt.offlinePlugin).toBe(true)
    expect(receipt.scienceFileExists).toBe(true)
    expect(receipt.scienceFileMatchesOfflinePlugin).toBe(true)
    expect(receipt.exeSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(receipt.desktopRunning).toBe(false)
    expect(receipt.pass).toBe(true)
  })

  it('fails when the file: spec points at some other existing tarball', () => {
    const { root, localAppData, userProfile, exe } = makeInstallFixture()
    const other = join(root, 'other-plugin.tgz')
    writeFile(other, 'other')
    writeFile(
      join(userProfile, '.dsh/profiles/desktop/package.json'),
      JSON.stringify({
        dependencies: {
          '@werden-science/dsh-science': `file:${other.replaceAll('\\', '/')}`,
        },
      }),
    )
    const receipt = collectInstallReceipt({
      localAppData,
      userProfile,
      pluginVersion: '0.3.0',
      exe,
    })
    expect(receipt.scienceFileExists).toBe(true)
    expect(receipt.scienceFileMatchesOfflinePlugin).toBe(false)
    expect(receipt.pass).toBe(false)
  })

  it('fails when the installer exe is missing from the receipt', () => {
    const { localAppData, userProfile, tgz } = makeInstallFixture()
    writeFile(
      join(userProfile, '.dsh/profiles/desktop/package.json'),
      JSON.stringify({
        dependencies: {
          '@werden-science/dsh-science': `file:${tgz.replaceAll('\\', '/')}`,
        },
      }),
    )
    const receipt = collectInstallReceipt({
      localAppData,
      userProfile,
      pluginVersion: '0.3.0',
    })
    expect(receipt.exeSha256).toBeNull()
    expect(receipt.pass).toBe(false)
  })

  it('records Desktop state without requiring the workbench to be running at install-receipt time', () => {
    const { localAppData, userProfile, tgz, exe } = makeInstallFixture()
    writeFile(
      join(userProfile, '.dsh/profiles/desktop/package.json'),
      JSON.stringify({
        dependencies: {
          '@werden-science/dsh-science': `file:${tgz.replaceAll('\\', '/')}`,
        },
      }),
    )
    const exited = collectInstallReceipt({
      localAppData,
      userProfile,
      pluginVersion: '0.3.0',
      exe,
      desktopPids: [],
    })
    expect(exited.desktopRunning).toBe(false)
    expect(exited.pass).toBe(true)
    const running = collectInstallReceipt({
      localAppData,
      userProfile,
      pluginVersion: '0.3.0',
      exe,
      desktopPids: ['4321'],
    })
    expect(running.desktopRunning).toBe(true)
    expect(running.pass).toBe(true)
  })

  it('fails closed when Desktop listing fails', () => {
    const spawn = () => ({ status: 1, stdout: '', stderr: 'listing failed' })
    expect(() => listDesktopProcesses({ spawn, platform: 'win32' })).toThrow(/listing failed/)
  })

  it('requires --exe for install receipts and accepts the pnpm -- separator', () => {
    expect(parseQaInstallerReceiptArgs([
      '--',
      '--receipt-dir', 'receipts',
      '--plugin-version', '0.3.0',
      '--exe', 'setup.exe',
    ])).toMatchObject({
      receiptDir: 'receipts',
      pluginVersion: '0.3.0',
      exe: 'setup.exe',
      kind: 'install',
    })
  })

  it('fails uninstall when the science plugin is still in the Desktop profile', () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-qa-uninstall-'))
    tempDirs.push(root)
    const localAppData = join(root, 'local')
    const userProfile = join(root, 'user')
    writeFile(join(localAppData, 'Programs/DeepSeek Harness/DeepSeek Harness.exe'), 'desktop')
    writeFile(
      join(userProfile, '.dsh/profiles/desktop/package.json'),
      JSON.stringify({
        dependencies: { '@werden-science/dsh-science': 'file:C:/offline/plugin.tgz' },
      }),
    )
    const receipt = collectUninstallReceipt({ localAppData, userProfile, desktopPids: [] })
    expect(receipt.scienceStillInProfile).toBe(true)
    expect(receipt.pass).toBe(false)
  })
})
