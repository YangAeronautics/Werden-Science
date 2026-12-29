#!/usr/bin/env node
/**
 * QA start checklist. Does not run the installer and never reads a password file.
 *
 * Usage:
 *   node scripts/qa-preflight.mjs --exe FILE --expected-sha256 HEX
 *     [--account NAME] [--local-app-data DIR] [--json]
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { userInfo } from 'node:os'

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function powershellFailed(result) {
  return Boolean(result.error) || result.status !== 0
}

// Windows PowerShell 5.1 Get-Process exits 1 when the named process is absent.
function isEmptyDesktopListing(result) {
  return !result.error
    && result.status === 1
    && String(result.stdout ?? '').trim() === ''
    && String(result.stderr ?? '').trim() === ''
}

function powershellDetail(result) {
  return result.error?.message || String(result.stderr || result.stdout || `exit ${result.status}`).trim()
}

export function listDesktopProcesses({ spawn = spawnSync, platform = process.platform } = {}) {
  if (platform !== 'win32') {
    throw new Error('QA preflight requires Windows')
  }
  const result = spawn('powershell.exe', [
    '-NoProfile',
    '-Command',
    "Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id",
  ], { encoding: 'utf8' })
  if (powershellFailed(result) && !isEmptyDesktopListing(result)) {
    throw new Error(`Desktop process listing failed: ${powershellDetail(result)}`)
  }
  return String(result.stdout ?? '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
}

export function detectAdministrator({ spawn = spawnSync, platform = process.platform } = {}) {
  if (platform !== 'win32') {
    throw new Error('QA preflight requires Windows')
  }
  const result = spawn('powershell.exe', [
    '-NoProfile',
    '-Command',
    [
      '$identity = [Security.Principal.WindowsIdentity]::GetCurrent()',
      "$adminSid = New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')",
      '$inGroup = $false',
      'foreach ($group in $identity.Groups) { if ($group -eq $adminSid) { $inGroup = $true } }',
      '$elevated = ([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
      "if ($inGroup -or $elevated) { 'true' } else { 'false' }",
    ].join('; '),
  ], { encoding: 'utf8' })
  if (powershellFailed(result)) {
    throw new Error(`administrator check failed: ${powershellDetail(result)}`)
  }
  const stdout = String(result.stdout ?? '').trim()
  if (!/^(true|false)$/i.test(stdout)) {
    throw new Error(`administrator check returned an unexpected result: ${stdout || '(empty)'}`)
  }
  return /^true$/i.test(stdout)
}

export function runQaPreflight({
  exe,
  expectedSha256,
  account = userInfo().username,
  currentAccount = userInfo().username,
  desktopPids = listDesktopProcesses(),
  isAdmin = detectAdministrator(),
} = {}) {
  const errors = []
  if (!exe) errors.push('--exe FILE is required')
  else if (!existsSync(exe)) errors.push(`installer exe missing: ${exe}`)
  else if (expectedSha256 && sha256File(exe).toLowerCase() !== String(expectedSha256).toLowerCase()) {
    errors.push('installer exe SHA256 does not match the payload-preflight receipt')
  }
  if (!expectedSha256) errors.push('--expected-sha256 HEX is required')
  if (!account) errors.push('QA account name is required')
  if (account && currentAccount && account.toLowerCase() !== currentAccount.toLowerCase()) {
    errors.push(`QA preflight must run as ${account}, current account is ${currentAccount}`)
  }
  if (/docker|administrator|admin$/i.test(account) || /docker|administrator|admin$/i.test(currentAccount)) {
    errors.push(`QA must run on a clean standard account, not ${currentAccount || account}`)
  }
  if (isAdmin) errors.push('QA account must be a standard user, not an administrator')
  if (desktopPids.length > 0) {
    errors.push('Desktop is still running; fully exit DeepSeek Harness before installer QA (exit 51 DesktopNotExited)')
  }
  return errors
}

export function parseQaPreflightArgs(argv) {
  const options = { json: false }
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
    if (arg === '--json') options.json = true
    else if (arg === '--exe') options.exe = take()
    else if (arg === '--expected-sha256') options.expectedSha256 = take()
    else if (arg === '--account') options.account = take()
    else if (arg === '--local-app-data') options.localAppData = take()
    else throw new Error(`Unknown argument "${arg}"`)
  }
  return options
}

function main() {
  if (process.platform !== 'win32') {
    throw new Error('QA preflight requires Windows')
  }
  const options = parseQaPreflightArgs(process.argv.slice(2))
  const errors = runQaPreflight({
    exe: options.exe ? resolve(options.exe) : undefined,
    expectedSha256: options.expectedSha256,
    account: options.account ?? userInfo().username,
    currentAccount: userInfo().username,
  })
  const ok = errors.length === 0
  if (options.json) console.log(JSON.stringify({ ok, errors }, null, 2))
  else if (!ok) {
    console.error('[FAIL] QA preflight:')
    for (const error of errors) console.error(`  - ${error}`)
  } else {
    console.log('[PASS] QA preflight')
  }
  process.exitCode = ok ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main()
  } catch (error) {
    console.error(`[FAIL] qa-preflight: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
