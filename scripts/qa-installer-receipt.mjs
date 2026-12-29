#!/usr/bin/env node
/**
 * Collect parameterized installer QA receipts. Default is collect-only.
 * Never reads or writes a QA password. Does not launch the installer.
 *
 * Usage:
 *   node scripts/qa-installer-receipt.mjs --receipt-dir DIR --plugin-version X.Y.Z --exe FILE
 *     [--kind install|uninstall] [--local-app-data DIR] [--user-profile DIR] [--expected-sha256 HEX]
 */

import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

export function listDesktopProcesses({ spawn = spawnSync, platform = process.platform } = {}) {
  if (platform !== 'win32') {
    throw new Error('QA installer receipts require Windows process listing')
  }
  const result = spawn('powershell.exe', [
    '-NoProfile',
    '-Command',
    "Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($env:USERPROFILE + '\\', [StringComparison]::OrdinalIgnoreCase) } | Select-Object -ExpandProperty Id",
  ], { encoding: 'utf8' })
  const emptyListing = !result.error
    && result.status === 1
    && String(result.stdout ?? '').trim() === ''
    && String(result.stderr ?? '').trim() === ''
  if ((result.error || result.status !== 0) && !emptyListing) {
    const detail = result.error?.message || String(result.stderr || result.stdout || `exit ${result.status}`).trim()
    throw new Error(`Desktop process listing failed: ${detail}`)
  }
  return String(result.stdout ?? '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
}

export function copyInstallerLogs(localAppData, receiptDir) {
  const logDir = join(localAppData, 'WerdenScience', 'Installer', 'logs')
  if (!existsSync(logDir) || !receiptDir) return []
  mkdirSync(receiptDir, { recursive: true })
  const copied = []
  for (const name of readdirSync(logDir)) {
    const from = join(logDir, name)
    const to = join(receiptDir, name)
    copyFileSync(from, to)
    copied.push(name)
  }
  return copied
}

const SCIENCE = '@werden-science/dsh-science'

export function expectedArchiveSpec(version) {
  return `https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v${version}.tar.gz`
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
}

function readScienceProfile(userProfile) {
  const profileDir = join(userProfile, '.dsh', 'profiles', 'desktop')
  const profilePath = join(profileDir, 'package.json')
  if (!existsSync(profilePath)) {
    return { qaProfileExists: false, scienceSpec: null, scienceVersion: null, lockfile: '', storeDir: null, legacyBackup: false }
  }
  const pkg = readJson(profilePath)
  const installed = join(profileDir, 'node_modules', '@werden-science', 'dsh-science', 'package.json')
  const lock = join(profileDir, 'pnpm-lock.yaml')
  const modules = join(profileDir, 'node_modules', '.modules.yaml')
  const store = existsSync(modules)
    ? /"?storeDir"?\s*:\s*"?([^"\r\n]+)"?/.exec(readFileSync(modules, 'utf8'))
    : null
  return {
    qaProfileExists: true,
    scienceSpec: pkg?.dependencies?.[SCIENCE] ?? null,
    scienceVersion: existsSync(installed) ? readJson(installed).version ?? null : null,
    lockfile: existsSync(lock) ? readFileSync(lock, 'utf8') : '',
    storeDir: store ? store[1].replaceAll('\\\\', '\\').trim() : null,
    legacyBackup: readdirSync(profileDir).some(name => name.startsWith('.werden-legacy-')),
  }
}

function isUnder(path, root) {
  if (!path) return false
  const normalize = value => resolve(value).replaceAll('\\', '/').toLowerCase()
  return normalize(path) === normalize(root) || normalize(path).startsWith(`${normalize(root)}/`)
}

function hasEntries(dir) {
  return existsSync(dir) && readdirSync(dir).length > 0
}

export function collectInstallReceipt({
  localAppData,
  userProfile,
  pluginVersion,
  exe,
  expectedSha256,
  desktopPids = [],
  receiptDir,
} = {}) {
  const installerRoot = join(localAppData, 'WerdenScience', 'Installer')
  const profile = readScienceProfile(userProfile)
  const expectedSpec = expectedArchiveSpec(pluginVersion)
  const exeSha256 = exe && existsSync(exe) ? sha256File(exe) : null
  const receipt = {
    schemaVersion: 2,
    kind: 'werden-qa-install-receipt',
    pluginVersion,
    exeSha256,
    expectedSha256: expectedSha256 ?? null,
    qaProfileExists: profile.qaProfileExists,
    scienceSpec: profile.scienceSpec,
    expectedSpec,
    scienceVersion: profile.scienceVersion,
    lockfileUsesArchive: profile.lockfile.includes(expectedSpec),
    privateStore: isUnder(profile.storeDir, installerRoot),
    offlineExists: existsSync(join(installerRoot, 'offline')),
    legacyBackup: profile.legacyBackup,
    payloadLeftover: hasEntries(join(installerRoot, 'payload')),
    desktopRunning: desktopPids.length > 0,
    copiedLogs: receiptDir ? copyInstallerLogs(localAppData, receiptDir) : [],
  }
  const exeBound = Boolean(exeSha256) && (
    !expectedSha256 || exeSha256.toLowerCase() === String(expectedSha256).trim().toLowerCase()
  )
  receipt.pass = Boolean(
    exeBound &&
    receipt.qaProfileExists &&
    receipt.scienceSpec === expectedSpec &&
    receipt.scienceVersion === pluginVersion &&
    receipt.lockfileUsesArchive &&
    !receipt.privateStore &&
    !receipt.offlineExists &&
    !receipt.legacyBackup &&
    !receipt.payloadLeftover,
  )
  return receipt
}

export function collectUninstallReceipt({
  localAppData,
  userProfile,
  desktopPids = [],
  receiptDir,
} = {}) {
  const profile = readScienceProfile(userProfile)
  const receipt = {
    schemaVersion: 2,
    kind: 'werden-qa-uninstall-receipt',
    installDirExists: existsSync(join(localAppData, 'Programs', 'Werden Science Installer')),
    offlineExists: existsSync(join(localAppData, 'WerdenScience', 'Installer', 'offline')),
    qaProfileExists: profile.qaProfileExists,
    scienceStillInProfile: (typeof profile.scienceSpec === 'string' && profile.scienceSpec.length > 0) || profile.scienceVersion !== null,
    legacyBackup: profile.legacyBackup,
    desktopStillInstalled: existsSync(join(localAppData, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe')),
    desktopRunning: desktopPids.length > 0,
    copiedLogs: receiptDir ? copyInstallerLogs(localAppData, receiptDir) : [],
  }
  receipt.pass = Boolean(
    !receipt.installDirExists &&
    !receipt.offlineExists &&
    !receipt.scienceStillInProfile &&
    !receipt.legacyBackup &&
    receipt.desktopStillInstalled,
  )
  return receipt
}

export function parseQaInstallerReceiptArgs(argv) {
  const options = { kind: 'install' }
  let separatorSeen = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const take = () => {
      const next = argv[index + 1]
      if (!next || next.startsWith('--')) throw new Error(`${arg} requires a value`)
      index += 1
      return next
    }
    if (arg === '--' && !separatorSeen) {
      separatorSeen = true
      continue
    }
    if (arg === '--collect-only') options.collectOnly = true
    else if (arg === '--receipt-dir') options.receiptDir = take()
    else if (arg === '--plugin-version') options.pluginVersion = take()
    else if (arg === '--local-app-data') options.localAppData = take()
    else if (arg === '--user-profile') options.userProfile = take()
    else if (arg === '--exe') options.exe = take()
    else if (arg === '--expected-sha256') options.expectedSha256 = take()
    else if (arg === '--kind') options.kind = take()
    else throw new Error(`Unknown argument "${arg}"`)
  }
  if (options.kind !== 'install' && options.kind !== 'uninstall') {
    throw new Error('--kind must be install or uninstall')
  }
  return options
}

function main() {
  const options = parseQaInstallerReceiptArgs(process.argv.slice(2))
  if (!options.receiptDir) throw new Error('--receipt-dir DIR is required')
  if (options.kind === 'install' && !options.pluginVersion) {
    throw new Error('--plugin-version X.Y.Z is required for install receipts')
  }
  if (options.kind === 'install' && !options.exe) {
    throw new Error('--exe FILE is required for install receipts')
  }
  const localAppData = resolve(options.localAppData ?? process.env.LOCALAPPDATA ?? '')
  const userProfile = resolve(options.userProfile ?? process.env.USERPROFILE ?? homedir())
  const desktopPids = listDesktopProcesses()
  mkdirSync(options.receiptDir, { recursive: true })
  const receipt = options.kind === 'uninstall'
    ? collectUninstallReceipt({ localAppData, userProfile, desktopPids, receiptDir: options.receiptDir })
    : collectInstallReceipt({
      localAppData,
      userProfile,
      pluginVersion: options.pluginVersion,
      exe: options.exe ? resolve(options.exe) : undefined,
      expectedSha256: options.expectedSha256,
      desktopPids,
      receiptDir: options.receiptDir,
    })
  const path = join(options.receiptDir, options.kind === 'uninstall' ? 'qa-uninstall.json' : 'qa-install.json')
  writeFileSync(path, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8')
  console.log(JSON.stringify(receipt, null, 2))
  process.exitCode = receipt.pass ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main()
  } catch (error) {
    console.error(`[FAIL] qa-installer-receipt: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
