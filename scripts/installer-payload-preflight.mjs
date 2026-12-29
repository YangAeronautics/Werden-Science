#!/usr/bin/env node
/**
 * Installer payload preflight. Run after payload/exe build and before QA.
 * Parameterized: no machine-local defaults. Does not run the installer.
 *
 * Usage:
 *   node scripts/installer-payload-preflight.mjs --payload DIR [--installer-root DIR]
 *     [--exe FILE --expected-sha256 HEX] [--json]
 */

import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ARCHIVE_PREFIX = 'https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v'
const REQUIRED_FUNCTIONS = [
  'Get-WerdenPluginBundleName',
  'Get-WerdenPluginArchiveUrl',
  'Assert-WerdenPluginBundle',
  'Get-WerdenPluginAddArguments',
  'Set-WerdenPluginArchiveSource',
  'Get-WerdenPluginRemoveArguments',
  'Test-WerdenLegacyInstallerProfile',
  'Start-WerdenLegacyDetach',
]
const REQUIRED_SCRIPTS = [
  'Clear-WerdenPayloadLinks.ps1',
  'Install-WerdenScience.ps1',
  'Uninstall-WerdenScience.ps1',
  'WerdenInstaller.psm1',
]

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function readText(path) {
  return existsSync(path) ? readFileSync(path, 'utf8').replace(/^\uFEFF/, '') : ''
}

function readJson(path, label, errors) {
  if (!existsSync(path)) {
    errors.push(`${label} is missing`)
    return null
  }
  try {
    return JSON.parse(readText(path))
  } catch (error) {
    errors.push(`${label} is invalid JSON: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

function findReparsePoints(root, errors) {
  const stack = [root]
  while (stack.length > 0) {
    const current = stack.pop()
    let entries
    try {
      entries = readdirSync(current)
    } catch (error) {
      errors.push(`payload directory unreadable: ${current}: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    for (const name of entries) {
      const full = join(current, name)
      const stat = lstatSync(full)
      if (stat.isSymbolicLink()) errors.push(`payload contains a reparse point: ${relative(root, full).replaceAll('\\', '/')}`)
      else if (stat.isDirectory()) stack.push(full)
    }
  }
}

export function extractPowerShellFunction(source, name) {
  const start = String(source).search(new RegExp(`function\\s+${name}\\b`))
  if (start < 0) return ''
  const rest = String(source).slice(start)
  const next = rest.slice(1).search(/\nfunction\s+/)
  return next < 0 ? rest : rest.slice(0, next + 1)
}

export function stripPowerShellComments(text) {
  return String(text)
    .split(/\r?\n/)
    .map(line => {
      let quote = null
      for (let index = 0; index < line.length; index += 1) {
        const char = line[index]
        if (quote) {
          if (char === quote) quote = null
          continue
        }
        if (char === "'" || char === '"') {
          quote = char
          continue
        }
        if (char === '#') return line.slice(0, index)
      }
      return line
    })
    .join('\n')
}

export function removeArgumentsPassOffline(moduleText) {
  const body = stripPowerShellComments(extractPowerShellFunction(moduleText, 'Get-WerdenPluginRemoveArguments'))
  return /--offline/.test(body)
}

function inspectScripts(dir, label) {
  const errors = []
  for (const name of REQUIRED_SCRIPTS) {
    if (!readText(join(dir, name))) errors.push(`${label}: missing ${name}`)
  }
  const moduleText = readText(join(dir, 'WerdenInstaller.psm1'))
  const installText = stripPowerShellComments(readText(join(dir, 'Install-WerdenScience.ps1')))
  const uninstallText = stripPowerShellComments(readText(join(dir, 'Uninstall-WerdenScience.ps1')))

  if (moduleText) {
    for (const name of REQUIRED_FUNCTIONS) {
      if (!extractPowerShellFunction(moduleText, name)) errors.push(`${label}: installer module must define ${name}`)
    }
    const add = stripPowerShellComments(extractPowerShellFunction(moduleText, 'Get-WerdenPluginAddArguments'))
    if (/--offline|--store-dir|--cache-dir/.test(add)) {
      errors.push(`${label}: plugin add must use the default pnpm store so later updates keep working`)
    }
    if (add && !add.includes('@werden-science/dsh-science@')) {
      errors.push(`${label}: plugin add must name the package when replacing an existing install`)
    }
    const archive = extractPowerShellFunction(moduleText, 'Get-WerdenPluginArchiveUrl')
    if (archive && !archive.includes(ARCHIVE_PREFIX)) {
      errors.push(`${label}: plugin source must be the official GitHub tag archive`)
    }
    if (removeArgumentsPassOffline(moduleText)) errors.push(`${label}: plugin remove arguments must not pass --offline`)
  }
  if (installText) {
    for (const name of ['Assert-WerdenPluginBundle', 'Set-WerdenPluginArchiveSource', 'Start-WerdenLegacyDetach']) {
      if (!installText.includes(name)) errors.push(`${label}: Install-WerdenScience.ps1 must call ${name}`)
    }
    if (/Publish-WerdenOfflineStore/.test(installText)) {
      errors.push(`${label}: Install-WerdenScience.ps1 must not publish a private offline store`)
    }
  }
  if (uninstallText) {
    if (/--offline/.test(uninstallText)) errors.push(`${label}: Uninstall-WerdenScience.ps1 must not pass --offline`)
    if (!uninstallText.includes('Test-WerdenLegacyInstallerProfile')) {
      errors.push(`${label}: Uninstall-WerdenScience.ps1 must handle profiles left by earlier installers`)
    }
  }
  return errors
}

export function inspectInstallerSources(installerRoot) {
  return inspectScripts(join(resolve(installerRoot), 'installer/windows/scripts'), 'installer source')
}

export function inspectPayload(payloadDir) {
  const errors = []
  const root = resolve(payloadDir)
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    return [`payload directory missing: ${root}`]
  }

  for (const legacy of ['pnpm-store', 'pnpm-cache']) {
    if (existsSync(join(root, legacy))) errors.push(`payload must not ship ${legacy}`)
  }
  if (existsSync(join(root, 'TAMPERED-FOR-QA.txt'))) errors.push('payload is marked TAMPERED-FOR-QA')
  findReparsePoints(root, errors)

  const pluginsDir = join(root, 'plugins')
  const release = readJson(join(pluginsDir, 'release-manifest.json'), 'payload plugins/release-manifest.json', errors)
  const version = typeof release?.version === 'string' ? release.version : ''
  if (release && !version) errors.push('payload release-manifest.json has no version')
  if (version) {
    const bundle = `werden-science-bundle-${version}.tgz`
    const bundlePath = join(pluginsDir, bundle)
    const extra = readdirSync(pluginsDir).filter(name => name.endsWith('.tgz') && name !== bundle)
    if (extra.length > 0) errors.push(`payload plugins/ has unexpected tarballs: ${extra.join(', ')}`)
    if (!existsSync(bundlePath)) {
      errors.push(`payload plugin bundle missing: plugins/${bundle}`)
    } else {
      const sums = readText(join(pluginsDir, 'SHA256SUMS')).split(/\r?\n/).filter(line => line.trim())
      const match = sums.length === 1 ? /^([0-9a-fA-F]{64})\s+\*?(\S+)$/.exec(sums[0].trim()) : null
      if (!match || match[2] !== bundle) errors.push(`payload plugins/SHA256SUMS must list only ${bundle}`)
      else if (match[1].toLowerCase() !== sha256File(bundlePath)) errors.push(`payload plugins/${bundle} does not match SHA256SUMS`)
    }
  }

  const manifest = readJson(join(root, 'payload-manifest.json'), 'payload payload-manifest.json', errors)
  if (manifest) {
    if (version && manifest.pluginVersion !== version) {
      errors.push(`payload-manifest.json pluginVersion ${manifest.pluginVersion} does not match ${version}`)
    }
    const files = Array.isArray(manifest.files) ? manifest.files : []
    if (files.length === 0) errors.push('payload-manifest.json lists no files')
    for (const file of files) {
      const path = join(root, String(file?.path ?? ''))
      if (!existsSync(path) || !statSync(path).isFile()) errors.push(`payload file missing: ${file?.path}`)
      else if (statSync(path).size !== file.bytes || sha256File(path) !== String(file.sha256).toLowerCase()) {
        errors.push(`payload file does not match payload-manifest.json: ${file.path}`)
      }
    }
  }

  errors.push(...inspectScripts(join(root, 'scripts'), 'payload'))
  return errors
}

export function inspectExe(exePath, expectedSha256) {
  const errors = []
  if (!exePath) return errors
  const abs = resolve(exePath)
  if (!existsSync(abs)) return [`installer exe missing: ${abs}`]
  const actual = sha256File(abs)
  if (expectedSha256 && actual.toLowerCase() !== String(expectedSha256).trim().toLowerCase()) {
    errors.push(`installer exe SHA256 ${actual} does not match expected ${expectedSha256}`)
  }
  return errors
}

export function runInstallerPayloadPreflight({
  payload,
  installerRoot,
  exe,
  expectedSha256,
} = {}) {
  const errors = []
  if (!payload) errors.push('--payload DIR is required')
  else errors.push(...inspectPayload(payload))
  if (installerRoot) errors.push(...inspectInstallerSources(installerRoot))
  errors.push(...inspectExe(exe, expectedSha256))
  return errors
}

export function parseInstallerPayloadPreflightArgs(argv) {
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
    else if (arg === '--payload') options.payload = take()
    else if (arg === '--installer-root') options.installerRoot = take()
    else if (arg === '--exe') options.exe = take()
    else if (arg === '--expected-sha256') options.expectedSha256 = take()
    else throw new Error(`Unknown argument "${arg}"`)
  }
  return options
}

function main() {
  const options = parseInstallerPayloadPreflightArgs(process.argv.slice(2))
  const errors = runInstallerPayloadPreflight(options)
  const ok = errors.length === 0
  if (options.json) {
    console.log(JSON.stringify({ ok, errors }, null, 2))
  } else if (!ok) {
    console.error('[FAIL] installer payload preflight — do not start QA:')
    for (const error of errors) console.error(`  - ${error}`)
  } else {
    const sha = options.exe && existsSync(resolve(options.exe)) ? sha256File(resolve(options.exe)) : null
    console.log(sha ? `[PASS] installer payload preflight sha256=${sha}` : '[PASS] installer payload preflight')
  }
  process.exitCode = ok ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main()
  } catch (error) {
    console.error(`[FAIL] installer payload preflight: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
