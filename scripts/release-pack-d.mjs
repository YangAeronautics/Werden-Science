#!/usr/bin/env node
/**
 * Pack + prebuilt D wrapper with identity skip.
 * Docs-only commits reuse the recorded pack/D receipt. Runtime/pack-input changes rebuild.
 * Does not publish, tag, or push.
 *
 * Usage:
 *   node scripts/release-pack-d.mjs --root DIR --receipt FILE --dsh VERSION
 *     [--vendor-dir DIR] [--work-dir DIR] [--python FILE] [--compile-baseline VER] [--dry-run] [--json]
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const PACK_INPUT_PREFIXES = [
  'packages/',
  'scripts/release-preflight.mjs',
  'scripts/release-artifacts.mjs',
  'scripts/ui-distribution-notices.mjs',
  'scripts/github-bundle-',
  'scripts/audit-prebuilt.mjs',
  'scripts/dsh-gate.mjs',
  'scripts/build-client-bundles.mjs',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'package.json',
  'tsdown.config.ts',
  'tsconfig.json',
  'tsconfig.base.json',
  'tsconfig.base.client.json',
  'tsconfig.client.json',
  'tsconfig.host.json',
  'packages/core/contracts/',
]

export function isDocsOnlyPath(relPath) {
  const path = String(relPath).replaceAll('\\', '/')
  if (path.startsWith('docs/')) return true
  if (path === 'README.md' || path === 'README.zh-CN.md' || path === 'CHANGELOG.md') return true
  if (path.startsWith('docs\\')) return true
  return false
}

export function isPackInputPath(relPath) {
  const path = String(relPath).replaceAll('\\', '/')
  return PACK_INPUT_PREFIXES.some(prefix => path === prefix || path.startsWith(prefix))
}

export function classifyChangedFiles(files) {
  const changed = files.map(file => String(file).replaceAll('\\', '/')).filter(Boolean)
  const packInputs = changed.filter(isPackInputPath)
  const docsOnly = changed.length > 0 && changed.every(isDocsOnlyPath)
  return { changed, packInputs, docsOnly, rebuild: packInputs.length > 0 }
}

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || result.stdout || '').trim()}`)
  }
  return (result.stdout ?? '').trim()
}

export function readPackIdentity(root) {
  const head = git(root, ['rev-parse', 'HEAD'])
  const dirty = git(root, ['status', '--porcelain'])
  return { head, dirty: dirty.length > 0 }
}

export function verifyPackArtifacts(root, receipt) {
  const errors = []
  if (!receipt?.version) return ['receipt is missing version']
  const dir = join(root, 'dist/release', receipt.version)
  const manifestPath = join(dir, 'release-manifest.json')
  if (!existsSync(manifestPath)) {
    errors.push(`pack artifacts missing: ${manifestPath}`)
    return errors
  }
  if (!receipt.manifestSha256 || sha256File(manifestPath) !== receipt.manifestSha256) {
    errors.push('release-manifest.json SHA256 does not match the pack/D receipt')
  }
  if (receipt.lockSha256) {
    const lockPath = join(root, 'pnpm-lock.yaml')
    if (!existsSync(lockPath) || sha256File(lockPath) !== receipt.lockSha256) {
      errors.push('pnpm-lock.yaml SHA256 does not match the pack/D receipt')
    }
  }
  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    errors.push(`release-manifest.json is invalid: ${error instanceof Error ? error.message : String(error)}`)
    return errors
  }
  const packages = Array.isArray(manifest?.packages) ? manifest.packages : []
  if (packages.length === 0) errors.push('release-manifest.json lists no packages')
  for (const pkg of packages) {
    const tarball = pkg?.tarball
    if (!tarball) {
      errors.push(`release-manifest.json package ${pkg?.name ?? '(unknown)'} is missing tarball`)
      continue
    }
    const tarballPath = join(dir, tarball)
    if (!existsSync(tarballPath)) {
      errors.push(`packed tarball missing: ${tarball}`)
      continue
    }
    if (pkg.sha256 && sha256File(tarballPath) !== pkg.sha256) {
      errors.push(`packed tarball SHA256 does not match the manifest: ${tarball}`)
    }
  }
  return errors
}

export function shouldSkipPackD({
  receipt,
  changedFiles,
  currentHead,
  dsh,
  compileBaseline,
  artifactErrors = [],
}) {
  if (!receipt || receipt.status !== 'PASS') return { skip: false, reason: 'no PASS pack/D receipt' }
  const classification = classifyChangedFiles(changedFiles)
  if (classification.rebuild) {
    return { skip: false, reason: `pack inputs changed: ${classification.packInputs.join(', ') || classification.changed.join(', ')}` }
  }
  if (!receipt.manifestSha256 || !receipt.distributionCommit) {
    return { skip: false, reason: 'receipt is missing manifestSha256 or distributionCommit' }
  }
  if (!receipt.dsh || !dsh || receipt.dsh !== dsh) {
    return { skip: false, reason: `DSH input changed: receipt ${receipt.dsh ?? '(missing)'} vs ${dsh ?? '(missing)'}` }
  }
  const expectedBaseline = compileBaseline ?? '0.3.0-rc.4'
  if (!receipt.compileBaseline || receipt.compileBaseline !== expectedBaseline) {
    return {
      skip: false,
      reason: `compile baseline changed: receipt ${receipt.compileBaseline ?? '(missing)'} vs ${expectedBaseline}`,
    }
  }
  if (artifactErrors.length > 0) {
    return { skip: false, reason: `pack artifacts missing or stale: ${artifactErrors.join('; ')}` }
  }
  return {
    skip: true,
    reason: `docs-only or unchanged pack inputs since ${receipt.sourceCommit}; HEAD ${currentHead} reuses D ${receipt.distributionCommit}`,
  }
}

export function allocateWorkDir(preferred, { userSpecified = false, exists = existsSync, now = Date.now } = {}) {
  if (!exists(preferred)) return preferred
  if (userSpecified) throw new Error(`work dir already exists: ${preferred}`)
  return `${preferred}-${now()}`
}

export function parsePackDArgs(argv) {
  const options = { json: false, dryRun: false }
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
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--root') options.root = take()
    else if (arg === '--receipt') options.receipt = take()
    else if (arg === '--dsh') options.dsh = take()
    else if (arg === '--vendor-dir') options.vendorDir = take()
    else if (arg === '--work-dir') options.workDir = take()
    else if (arg === '--python') options.python = take()
    else if (arg === '--compile-baseline') options.compileBaseline = take()
    else throw new Error(`Unknown argument "${arg}"`)
  }
  return options
}

function run(root, command, args) {
  const resolved = process.platform === 'win32' && command === 'pnpm' ? 'pnpm.cmd' : command
  const result = spawnSync(resolved, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: 'inherit',
    windowsHide: true,
    shell: process.platform === 'win32' && command === 'pnpm',
  })
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed with ${result.status}`)
}

function main() {
  const options = parsePackDArgs(process.argv.slice(2))
  if (!options.root || !options.receipt || !options.dsh) {
    throw new Error('--root DIR --receipt FILE --dsh VERSION are required')
  }
  const root = resolve(options.root)
  const identity = readPackIdentity(root)
  if (identity.dirty) throw new Error('worktree is dirty; pack/D requires a clean tree')

  let receipt = null
  if (existsSync(options.receipt)) {
    receipt = JSON.parse(readFileSync(options.receipt, 'utf8'))
  }
  const changedFiles = receipt?.sourceCommit
    ? git(root, ['diff', '--name-only', `${receipt.sourceCommit}..HEAD`]).split(/\r?\n/).filter(Boolean)
    : ['(no prior receipt)']
  const compileBaseline = options.compileBaseline ?? '0.3.0-rc.4'
  const artifactErrors = receipt?.status === 'PASS' ? verifyPackArtifacts(root, receipt) : []
  const decision = shouldSkipPackD({
    receipt,
    changedFiles,
    currentHead: identity.head,
    dsh: options.dsh,
    compileBaseline,
    artifactErrors,
  })
  if (decision.skip) {
    const payload = { ok: true, skipped: true, reason: decision.reason, receipt }
    console.log(options.json ? JSON.stringify(payload, null, 2) : `[PASS] skip pack/D: ${decision.reason}`)
    return
  }
  if (options.dryRun) {
    console.log(JSON.stringify({ ok: true, skipped: false, reason: decision.reason, head: identity.head }, null, 2))
    return
  }

  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
  // release-manifest.json records its source commit from GITHUB_SHA.
  process.env.GITHUB_SHA = identity.head
  run(root, 'pnpm', ['run', 'release:check', '--', '--dsh', options.dsh])
  run(root, 'pnpm', ['run', 'release:pack', '--', '--dsh', options.dsh])
  run(root, 'node', ['scripts/release-artifacts.mjs', 'verify-dir', '--dir', `dist/release/${version}`, '--version', version])

  const manifestPath = join(root, 'dist/release', version, 'release-manifest.json')
  const lockPath = join(root, 'pnpm-lock.yaml')
  const manifestSha256 = sha256File(manifestPath)
  const lockSha256 = sha256File(lockPath)
  const vendorDir = resolve(options.vendorDir ?? join(tmpdir(), `werden-bundle-vendor-${identity.head.slice(0, 8)}`))
  const workDir = allocateWorkDir(
    resolve(options.workDir ?? join(tmpdir(), `werden-bundle-work-${identity.head.slice(0, 8)}`)),
    { userSpecified: Boolean(options.workDir) },
  )
  mkdirSync(vendorDir, { recursive: true })

  const range = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).engines.dsh
  const baseline = compileBaseline
  run(root, 'node', [
    'scripts/github-bundle-vendor.mjs',
    '--release-dir', `dist/release/${version}`,
    '--source-commit', identity.head,
    '--manifest-sha256', manifestSha256,
    '--lock-file', 'pnpm-lock.yaml',
    '--lock-sha256', lockSha256,
    '--dsh-range', range,
    '--compile-baseline', baseline,
    '--source-git-dir', root,
    '--vendor-dir', vendorDir,
  ])
  const outJson = `${options.receipt}.d.json`
  const distributeArgs = [
    'scripts/github-bundle-distribute.mjs',
    '--release-dir', `dist/release/${version}`,
    '--source-commit', identity.head,
    '--manifest-sha256', manifestSha256,
    '--lock-file', 'pnpm-lock.yaml',
    '--lock-sha256', lockSha256,
    '--dsh-range', range,
    '--compile-baseline', baseline,
    '--source-git-dir', root,
    '--vendor-dir', vendorDir,
    '--work-dir', workDir,
    '--repo-dir', root,
    '--out-json', outJson,
  ]
  if (options.python) distributeArgs.push('--python', options.python)
  run(root, 'node', distributeArgs)
  const distributed = JSON.parse(readFileSync(outJson, 'utf8'))
  const distributionCommit = distributed.commit ?? distributed.distributionCommit ?? null
  if (!distributionCommit) throw new Error('distribution output has no commit')
  // Pre-release copy of the tag archive for isolated host checks. The release installer uses the public archive.
  const bundleArchive = join(workDir, `werden-science-bundle-${version}.tgz`)
  git(root, ['archive', '--format=tar.gz', `--prefix=Werden-Science-${version}/`, '-o', bundleArchive, distributionCommit])
  run(root, 'node', [
    'scripts/plugin-bundle-archive.mjs', 'inspect',
    '--archive', bundleArchive,
    '--release-manifest', manifestPath,
    '--metadata', join(workDir, 'plugin-bundle.json'),
  ])
  const nextReceipt = {
    schemaVersion: 1,
    kind: 'werden-pack-d-receipt',
    status: 'PASS',
    sourceCommit: identity.head,
    manifestSha256,
    lockSha256,
    distributionCommit,
    bundleArchive,
    version,
    dsh: options.dsh,
    compileBaseline: baseline,
  }
  writeFileSync(options.receipt, `${JSON.stringify(nextReceipt, null, 2)}\n`, 'utf8')
  console.log(`[PASS] pack/D rebuilt for ${identity.head}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main()
  } catch (error) {
    console.error(`[FAIL] release-pack-d: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
