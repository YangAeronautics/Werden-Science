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
    "Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id",
  ], { encoding: 'utf8' })
  if (result.error || result.status !== 0) {
    const detail = result.error?.message || String(result.stderr || result.stdout || `exit ${result.status}`).trim()
    throw new Error(`Desktop process listing failed: ${detail}`)
  }
  return String(result.stdout ?? '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
}

export function resolveFileSpec(spec) {
  if (typeof spec !== 'string' || !spec.startsWith('file:')) return null
  let raw = spec.slice('file:'.length)
  if (raw.startsWith('///')) raw = raw.slice(3)
  else if (raw.startsWith('//')) raw = raw.slice(2)
  try {
    raw = decodeURIComponent(raw)
  } catch {
    // Keep the original file: path when it is not URI-encoded.
  }
  if (/^\/[A-Za-z]:[\\/]/.test(raw)) raw = raw.slice(1)
  return resolve(raw)
}

function samePath(left, right) {
  if (!left || !right) return false
  const normalize = value => resolve(value).replaceAll('\\', '/').toLowerCase()
  return normalize(left) === normalize(right)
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

function readScienceSpec(userProfile, pluginTgz) {
  const profilePath = join(userProfile, '.dsh', 'profiles', 'desktop', 'package.json')
  if (!existsSync(profilePath)) {
    return {
      qaProfileExists: false,
      scienceSpec: null,
      scienceFileExists: null,
      scienceFilePointsAtPayload: null,
      scienceFileMatchesOfflinePlugin: null,
    }
  }
  const pkg = JSON.parse(readFileSync(profilePath, 'utf8'))
  const spec = pkg?.dependencies?.['@werden-science/dsh-science'] ?? null
  let scienceFileExists = null
  let scienceFilePointsAtPayload = null
  let scienceFileMatchesOfflinePlugin = null
  const filePath = resolveFileSpec(spec)
  if (filePath) {
    scienceFileExists = existsSync(filePath)
    scienceFilePointsAtPayload = /[/\\]payload[/\\]/.test(filePath)
    scienceFileMatchesOfflinePlugin = samePath(filePath, pluginTgz)
  }
  return {
    qaProfileExists: true,
    scienceSpec: spec,
    scienceFileExists,
    scienceFilePointsAtPayload,
    scienceFileMatchesOfflinePlugin,
  }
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
  const offline = join(localAppData, 'WerdenScience', 'Installer', 'offline')
  const pluginTgz = join(offline, 'plugins', `werden-science-dsh-science-${pluginVersion}.tgz`)
  const profile = readScienceSpec(userProfile, pluginTgz)
  const exeSha256 = exe && existsSync(exe) ? sha256File(exe) : null
  const receipt = {
    schemaVersion: 1,
    kind: 'werden-qa-install-receipt',
    pluginVersion,
    exeSha256,
    expectedSha256: expectedSha256 ?? null,
    offlineStore: existsSync(join(offline, 'pnpm-store')),
    offlineCache: existsSync(join(offline, 'pnpm-cache')),
    offlinePlugin: existsSync(pluginTgz),
    qaProfileExists: profile.qaProfileExists,
    scienceSpec: profile.scienceSpec,
    scienceFileExists: profile.scienceFileExists,
    scienceFilePointsAtPayload: profile.scienceFilePointsAtPayload,
    scienceFileMatchesOfflinePlugin: profile.scienceFileMatchesOfflinePlugin,
    payloadLeftover: existsSync(join(localAppData, 'WerdenScience', 'Installer', 'payload')),
    desktopRunning: desktopPids.length > 0,
    copiedLogs: receiptDir ? copyInstallerLogs(localAppData, receiptDir) : [],
  }
  const exeBound = Boolean(exeSha256) && (
    !expectedSha256 || exeSha256.toLowerCase() === String(expectedSha256).trim().toLowerCase()
  )
  receipt.pass = Boolean(
    exeBound &&
    receipt.offlineStore &&
    receipt.offlineCache &&
    receipt.offlinePlugin &&
    receipt.qaProfileExists &&
    receipt.scienceFileExists === true &&
    receipt.scienceFilePointsAtPayload !== true &&
    receipt.scienceFileMatchesOfflinePlugin === true,
  )
  return receipt
}

export function collectUninstallReceipt({
  localAppData,
  userProfile,
  desktopPids = [],
  receiptDir,
} = {}) {
  const profile = readScienceSpec(userProfile, '')
  const receipt = {
    schemaVersion: 1,
    kind: 'werden-qa-uninstall-receipt',
    installDirExists: existsSync(join(localAppData, 'Programs', 'Werden Science Installer')),
    offlineExists: existsSync(join(localAppData, 'WerdenScience', 'Installer', 'offline')),
    qaProfileExists: profile.qaProfileExists,
    scienceStillInProfile: typeof profile.scienceSpec === 'string' && profile.scienceSpec.length > 0,
    desktopStillInstalled: existsSync(join(localAppData, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe')),
    desktopRunning: desktopPids.length > 0,
    copiedLogs: receiptDir ? copyInstallerLogs(localAppData, receiptDir) : [],
  }
  receipt.pass = Boolean(
    !receipt.installDirExists &&
    !receipt.offlineExists &&
    !receipt.scienceStillInProfile &&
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
