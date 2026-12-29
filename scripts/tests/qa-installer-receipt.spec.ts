import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collectInstallReceipt,
  collectUninstallReceipt,
  expectedArchiveSpec,
  listDesktopProcesses,
  parseQaInstallerReceiptArgs,
} from '../qa-installer-receipt.mjs'

const tempDirs: string[] = []
const SPEC = expectedArchiveSpec('0.3.1')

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

function makeInstallFixture(spec = SPEC, version = '0.3.1') {
  const root = mkdtempSync(join(tmpdir(), 'werden-qa-receipt-'))
  tempDirs.push(root)
  const localAppData = join(root, 'local')
  const userProfile = join(root, 'user')
  const profile = join(userProfile, '.dsh/profiles/desktop')
  const exe = join(root, 'WerdenScience-Setup-0.3.1.exe')
  writeFile(exe, 'exe')
  writeFile(join(profile, 'package.json'), JSON.stringify({ dependencies: { '@werden-science/dsh-science': spec } }))
  writeFile(join(profile, 'pnpm-lock.yaml'), `specifier: ${spec}\n`)
  writeFile(join(profile, 'node_modules/@werden-science/dsh-science/package.json'), JSON.stringify({ version }))
  writeFile(join(profile, 'node_modules/.modules.yaml'), JSON.stringify({ storeDir: join(localAppData, 'pnpm/store/v11') }, null, 2))
  const collect = (extra: Record<string, unknown> = {}) => collectInstallReceipt({ localAppData, userProfile, pluginVersion: '0.3.1', exe, ...extra })
  return { root, localAppData, userProfile, profile, exe, collect }
}

describe('QA installer receipts', () => {
  it('passes when the profile records the GitHub archive source of the installed version', () => {
    const receipt = makeInstallFixture().collect()
    expect(receipt.scienceSpec).toBe(SPEC)
    expect(receipt.scienceVersion).toBe('0.3.1')
    expect(receipt.exeSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(receipt.pass).toBe(true)
  })

  it('fails when the profile keeps a local file: source', () => {
    const receipt = makeInstallFixture('file:C:/x/payload/run/plugins/werden-science-bundle-0.3.1.tgz').collect()
    expect(receipt.pass).toBe(false)
  })

  it('fails when the installed version differs', () => {
    expect(makeInstallFixture(SPEC, '0.3.0').collect().pass).toBe(false)
  })

  it('fails when the profile uses a private installer store', () => {
    const { localAppData, profile, collect } = makeInstallFixture()
    writeFile(join(profile, 'node_modules/.modules.yaml'), JSON.stringify({ storeDir: join(localAppData, 'WerdenScience/Installer/offline/pnpm-store/v11') }, null, 2))
    const receipt = collect()
    expect(receipt.privateStore).toBe(true)
    expect(receipt.pass).toBe(false)
  })

  it('fails when payload or a legacy backup is left behind', () => {
    const a = makeInstallFixture()
    writeFile(join(a.localAppData, 'WerdenScience/Installer/payload/run/x'), 'x')
    expect(a.collect().pass).toBe(false)
    const b = makeInstallFixture()
    writeFile(join(b.profile, '.werden-legacy-1/pnpm-lock.yaml'), 'x')
    expect(b.collect().pass).toBe(false)
  })

  it('fails when the installer exe is missing from the receipt', () => {
    const receipt = makeInstallFixture().collect({ exe: undefined })
    expect(receipt.exeSha256).toBeNull()
    expect(receipt.pass).toBe(false)
  })

  it('records Desktop state without requiring the workbench to be running at install-receipt time', () => {
    const receipt = makeInstallFixture().collect({ desktopPids: ['4321'] })
    expect(receipt.desktopRunning).toBe(true)
    expect(receipt.pass).toBe(true)
  })

  it('fails closed when Desktop listing fails', () => {
    const spawn = () => ({ status: 1, stdout: '', stderr: 'listing failed' })
    expect(() => listDesktopProcesses({ spawn, platform: 'win32' })).toThrow(/listing failed/)
  })

  it('treats an empty Windows PowerShell process listing as Desktop fully exited', () => {
    const spawn = () => ({ status: 1, stdout: '', stderr: '' })
    expect(listDesktopProcesses({ spawn, platform: 'win32' })).toEqual([])
  })

  it('requires --exe for install receipts and accepts the pnpm -- separator', () => {
    expect(parseQaInstallerReceiptArgs([
      '--',
      '--receipt-dir', 'receipts',
      '--plugin-version', '0.3.1',
      '--exe', 'setup.exe',
    ])).toMatchObject({
      receiptDir: 'receipts',
      pluginVersion: '0.3.1',
      exe: 'setup.exe',
      kind: 'install',
    })
  })

  it('fails uninstall when the science plugin is still in the Desktop profile', () => {
    const { localAppData, userProfile } = makeInstallFixture()
    writeFile(join(localAppData, 'Programs/DeepSeek Harness/DeepSeek Harness.exe'), 'desktop')
    const receipt = collectUninstallReceipt({ localAppData, userProfile, desktopPids: [] })
    expect(receipt.scienceStillInProfile).toBe(true)
    expect(receipt.pass).toBe(false)
  })
})
