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
import { basename, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const REGISTRY_DIR = 'https%3A+registry.npmjs.org'
const SCOPE = '@werden-science'

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function walk(root, visit) {
  const unreadable = []
  if (!existsSync(root)) return unreadable
  const stack = [root]
  while (stack.length > 0) {
    const current = stack.pop()
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch (error) {
      unreadable.push(`${current}: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    for (const entry of entries) {
      const full = join(current, entry.name)
      visit(full, entry)
      let isLink = false
      try {
        isLink = lstatSync(full).isSymbolicLink()
      } catch (error) {
        unreadable.push(`${full}: ${error instanceof Error ? error.message : String(error)}`)
        continue
      }
      if (entry.isDirectory() && !isLink) stack.push(full)
    }
  }
  return unreadable
}

function isReparse(path) {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch (error) {
    throw new Error(`cannot inspect ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function readText(path) {
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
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

function findMetadataFile(cacheRoot, scope, name) {
  const expected = `${name}.jsonl`
  const hits = []
  walk(cacheRoot, full => {
    if (basename(full) === expected) hits.push(full)
  })
  return hits.find(full => full.replaceAll('\\', '/').includes(`/${scope}/`)) ?? hits[0] ?? null
}

export function inspectInstallerSources(installerRoot) {
  const errors = []
  const root = resolve(installerRoot)
  const modulePath = join(root, 'installer/windows/scripts/WerdenInstaller.psm1')
  const uninstallPath = join(root, 'installer/windows/scripts/Uninstall-WerdenScience.ps1')
  const installPath = join(root, 'installer/windows/scripts/Install-WerdenScience.ps1')
  const clearPath = join(root, 'installer/windows/scripts/Clear-WerdenPayloadLinks.ps1')
  const moduleText = readText(modulePath)
  const uninstallText = readText(uninstallPath)
  const installText = readText(installPath)

  if (!moduleText) errors.push(`missing installer module: ${modulePath}`)
  if (!existsSync(clearPath)) {
    errors.push(`missing reparse cleanup script: ${clearPath}`)
  }
  if (!existsSync(installPath) || !installText) {
    errors.push(`missing install script: ${installPath}`)
  }
  if (!existsSync(uninstallPath) || !uninstallText) {
    errors.push(`missing uninstall script: ${uninstallPath}`)
  }
  if (moduleText && !/--cache-dir/.test(moduleText)) {
    errors.push('plugin add arguments must pass --cache-dir')
  }
  if (moduleText && !extractPowerShellFunction(moduleText, 'Get-WerdenPluginRemoveArguments')) {
    errors.push('installer module must define Get-WerdenPluginRemoveArguments')
  }
  if (moduleText && removeArgumentsPassOffline(moduleText)) {
    errors.push('plugin remove arguments must not pass --offline')
  }
  if (uninstallText && /--offline/.test(stripPowerShellComments(uninstallText))) {
    errors.push('Uninstall-WerdenScience.ps1 must not pass --offline')
  }
  if (moduleText && !/offline/.test(moduleText)) {
    errors.push('installer module must persist the offline store/cache/plugins directory')
  }
  if (moduleText && !/plugins/.test(moduleText)) {
    errors.push('installer module must copy plugin tarballs to the persisted offline plugins directory')
  }
  if (installText && !/Publish-WerdenOfflineStore/.test(installText)) {
    errors.push('Install-WerdenScience.ps1 must publish the offline store before plugin add')
  }
  return errors
}

export function inspectPayload(payloadDir) {
  const errors = []
  const root = resolve(payloadDir)
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    return [`payload directory missing: ${root}`]
  }

  const cacheDir = join(root, 'pnpm-cache')
  if (!existsSync(cacheDir) || !statSync(cacheDir).isDirectory()) {
    errors.push('payload pnpm-cache is missing; --offline resolves ranges from the metadata cache')
  } else {
    const files = []
    const unreadable = walk(cacheDir, full => {
      try {
        if (statSync(full).isFile()) files.push(full)
      } catch (error) {
        errors.push(`payload pnpm-cache entry unreadable: ${full}: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
    for (const item of unreadable) errors.push(`payload pnpm-cache unreadable: ${item}`)
    if (files.length === 0) errors.push('payload pnpm-cache is empty')
    if (!findMetadataFile(cacheDir, '@deepseek-ai', 'schemastery')) {
      errors.push('payload pnpm-cache is missing @deepseek-ai/schemastery metadata')
    }
  }

  const pluginsDir = join(root, 'plugins')
  const manifestPath = join(pluginsDir, 'release-manifest.json')
  if (!existsSync(manifestPath)) {
    errors.push('payload plugins/release-manifest.json is missing')
  } else {
    let manifest
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    } catch (error) {
      errors.push(`payload release-manifest.json is invalid JSON: ${error instanceof Error ? error.message : String(error)}`)
      manifest = null
    }
    const packages = Array.isArray(manifest?.packages) ? manifest.packages : []
    if (packages.length === 0) errors.push('payload release-manifest.json lists no packages')
    for (const pkg of packages) {
      const name = String(pkg?.name ?? '')
      const unscoped = name.startsWith(`${SCOPE}/`) ? name.slice(SCOPE.length + 1) : ''
      if (!unscoped) {
        errors.push(`unexpected package name in payload manifest: ${name || '(empty)'}`)
        continue
      }
      const tarball = String(pkg?.tarball ?? '')
      if (!tarball) {
        errors.push(`payload release-manifest.json package ${name} is missing tarball`)
      } else if (!existsSync(join(pluginsDir, tarball))) {
        errors.push(`payload plugin tarball missing: plugins/${tarball}`)
      }
      const meta = findMetadataFile(cacheDir, SCOPE, unscoped)
      if (!meta) {
        errors.push(`payload pnpm-cache is missing unpublished metadata ${SCOPE}/${unscoped}.jsonl`)
        continue
      }
      const normalized = meta.replaceAll('\\', '/')
      if (!normalized.includes(`/${REGISTRY_DIR}/${SCOPE}/${unscoped}.jsonl`) && !normalized.endsWith(`/${SCOPE}/${unscoped}.jsonl`)) {
        errors.push(`unpublished metadata filename must be ${SCOPE}/${unscoped}.jsonl, found ${relative(root, meta)}`)
      }
      if (basename(meta).includes('+') || basename(meta).includes('%2F') || basename(meta).includes('/')) {
        errors.push(`unpublished metadata filename must not encode the scope into the file name: ${basename(meta)}`)
      }
    }
  }

  const scriptsDir = join(root, 'scripts')
  if (!existsSync(join(scriptsDir, 'Clear-WerdenPayloadLinks.ps1'))) {
    errors.push('payload scripts/Clear-WerdenPayloadLinks.ps1 is missing; NSIS RMDir /r follows pnpm reparse points')
  }
  const payloadModule = readText(join(scriptsDir, 'WerdenInstaller.psm1'))
  if (payloadModule) {
    if (!/--cache-dir/.test(payloadModule)) errors.push('payload WerdenInstaller.psm1 plugin add must pass --cache-dir')
    if (removeArgumentsPassOffline(payloadModule)) {
      errors.push('payload WerdenInstaller.psm1 plugin remove must not pass --offline')
    }
    if (!/PluginDir/.test(payloadModule) && !/offline/.test(payloadModule)) {
      errors.push('payload installer must persist plugin tarballs after payload cleanup')
    }
  } else if (existsSync(scriptsDir)) {
    errors.push('payload scripts/WerdenInstaller.psm1 is missing')
  }

  const storeDir = join(root, 'pnpm-store')
  if (!existsSync(storeDir)) {
    errors.push('payload pnpm-store is missing')
  } else {
    const unreadable = walk(storeDir, full => {
      if (!isReparse(full)) return
      const rel = relative(storeDir, full).replaceAll('\\', '/')
      if (!/^v\d+\/projects(\/|$)/.test(rel)) {
        errors.push(`payload pnpm-store has a reparse point outside v*/projects: ${rel}`)
      }
    })
    for (const item of unreadable) errors.push(`payload pnpm-store unreadable: ${item}`)
  }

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
