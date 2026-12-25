#!/usr/bin/env node
/**
 * Verify locally packed release directories and GitHub Release API payloads.
 * This is a read-only verifier used before and after draft upload/publish.
 */

import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

function sha256File(path) {
  return new Promise((resolveHash, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('error', reject)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('end', () => resolveHash(hash.digest('hex')))
  })
}

function parseChecksums(text) {
  const entries = new Map()
  const errors = []
  const lines = String(text).replaceAll('\r\n', '\n').split('\n').filter(line => line.trim() !== '')
  for (const line of lines) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line)
    if (!match) {
      errors.push(`SHA256SUMS has malformed line: ${line.slice(0, 120)}`)
      continue
    }
    const [, digest, name] = match
    if (entries.has(name)) errors.push(`SHA256SUMS repeats ${name}`)
    entries.set(name, digest)
  }
  return { entries, errors }
}

export async function verifyReleaseDirectory(releaseDir, { version } = {}) {
  const dir = resolve(releaseDir)
  const errors = []
  if (!existsSync(dir)) return { ok: false, version, releaseDir: dir, fileCount: 0, packageCount: 0, assets: [], errors: [`release directory missing: ${dir}`] }
  const manifestPath = join(dir, 'release-manifest.json')
  const sumsPath = join(dir, 'SHA256SUMS')
  if (!existsSync(manifestPath)) errors.push('release-manifest.json is missing')
  if (!existsSync(sumsPath)) errors.push('SHA256SUMS is missing')
  if (errors.length > 0) return { ok: false, version, releaseDir: dir, fileCount: 0, packageCount: 0, assets: [], errors }

  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    return { ok: false, version, releaseDir: dir, fileCount: 0, packageCount: 0, assets: [], errors: [`release-manifest.json is invalid JSON: ${error.message}`] }
  }
  if (version && manifest.version !== version) errors.push(`manifest version ${String(manifest.version)} != expected ${version}`)
  const packages = Array.isArray(manifest.packages) ? manifest.packages : []
  if (packages.length === 0) errors.push('release-manifest.json has no packages')
  const parsedSums = parseChecksums(readFileSync(sumsPath, 'utf8'))
  errors.push(...parsedSums.errors)

  const expected = new Map()
  for (const pkg of packages) {
    const name = basename(String(pkg.tarball ?? ''))
    if (!name) {
      errors.push(`manifest package ${String(pkg.name)} has no tarball name`)
      continue
    }
    expected.set(name, pkg)
  }
  const actualDirEntries = readdirSync(dir, { withFileTypes: true })
  for (const entry of actualDirEntries) {
    if (entry.isDirectory()) errors.push(`unexpected directory in release dir: ${entry.name}`)
  }
  const actualFiles = actualDirEntries.filter(entry => entry.isFile()).map(entry => entry.name).sort()
  const expectedFiles = [...expected.keys(), 'release-manifest.json', 'SHA256SUMS'].sort()
  for (const name of actualFiles) {
    if (!expectedFiles.includes(name)) errors.push(`unexpected file in release dir: ${name}`)
  }
  for (const name of expectedFiles) {
    if (!actualFiles.includes(name)) errors.push(`missing release file: ${name}`)
  }
  if (parsedSums.entries.size !== expected.size) {
    errors.push(`SHA256SUMS lists ${parsedSums.entries.size} tarballs; manifest lists ${expected.size}`)
  }

  const assets = []
  for (const name of actualFiles) {
    const filePath = join(dir, name)
    const size = statSync(filePath).size
    const sha256 = await sha256File(filePath)
    assets.push({ name, size, sha256 })
    if (expected.has(name)) {
      const pkg = expected.get(name)
      if (Number(pkg.size) !== size) errors.push(`${name}: size ${size} != manifest ${String(pkg.size)}`)
      if (pkg.sha256 !== sha256) errors.push(`${name}: sha256 mismatch vs manifest`)
      const sum = parsedSums.entries.get(name)
      if (sum === undefined) errors.push(`${name}: missing from SHA256SUMS`)
      else if (sum !== sha256) errors.push(`${name}: sha256 mismatch vs SHA256SUMS`)
    }
  }
  for (const [name, digest] of parsedSums.entries) {
    if (!expected.has(name)) {
      errors.push(`SHA256SUMS lists ${name}, which is not a manifest tarball`)
      continue
    }
    const asset = assets.find(item => item.name === name)
    if (asset && asset.sha256 !== digest) errors.push(`${name}: SHA256SUMS digest does not match file`)
  }
  return {
    ok: errors.length === 0,
    version: manifest.version ?? null,
    releaseDir: dir,
    fileCount: actualFiles.length,
    packageCount: packages.length,
    assets,
    errors,
  }
}

export function verifyReleaseJson(payload, { tag, version, releaseDir, expectDraft, expectPrerelease, expectImmutable } = {}) {
  const errors = []
  const releases = Array.isArray(payload) ? payload : [payload]
  const release = releases.find(item => item && item.tag_name === tag)
  if (!release) return { ok: false, tag, releaseId: null, errors: [`release ${tag} not found in JSON payload`] }
  if (version && release.tag_name !== `v${version}`) errors.push(`release tag ${release.tag_name} != v${version}`)
  for (const [key, expected, label] of [
    ['draft', expectDraft, 'draft'],
    ['prerelease', expectPrerelease, 'prerelease'],
    ['immutable', expectImmutable, 'immutable'],
  ]) {
    if (expected === undefined) continue
    if (Boolean(release[key]) !== Boolean(expected)) errors.push(`release ${label}=${String(Boolean(release[key]))}, expected ${String(Boolean(expected))}`)
  }
  const releaseAssets = Array.isArray(release.assets) ? release.assets : []
  const localFiles = existsSync(releaseDir)
    ? readdirSync(releaseDir, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => entry.name).sort()
    : []
  const byName = new Map(releaseAssets.map(asset => [asset.name, asset]))
  for (const name of localFiles) {
    const asset = byName.get(name)
    if (!asset) {
      errors.push(`release asset missing on GitHub: ${name}`)
      continue
    }
    const size = statSync(join(releaseDir, name)).size
    if (Number(asset.size) !== size) errors.push(`release asset ${name}: size ${String(asset.size)} != local ${size}`)
    if (asset.state !== undefined && asset.state !== 'uploaded') errors.push(`release asset ${name}: state=${String(asset.state)}`)
  }
  for (const asset of releaseAssets) {
    if (!localFiles.includes(asset.name)) errors.push(`unexpected release asset on GitHub: ${asset.name}`)
  }
  return {
    ok: errors.length === 0,
    tag: release.tag_name,
    releaseId: release.id ?? null,
    draft: Boolean(release.draft),
    prerelease: Boolean(release.prerelease),
    immutable: Boolean(release.immutable),
    assetCount: releaseAssets.length,
    localFileCount: localFiles.length,
    errors,
  }
}

function parseOptionalBoolean(value) {
  if (value === undefined) return undefined
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  throw new Error(`expected boolean true/false, got ${String(value)}`)
}

function parseOptions(argv) {
  const command = argv[0]
  const options = { json: false }
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--json') {
      options.json = true
      continue
    }
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`)
    const eq = arg.indexOf('=')
    const key = (eq === -1 ? arg.slice(2) : arg.slice(2, eq)).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
    const value = eq === -1 ? argv[++index] : arg.slice(eq + 1)
    if (value === undefined || value.startsWith('--')) throw new Error(`--${key} requires a value`)
    options[key] = value
  }
  return { command, options }
}

const USAGE = `Usage:
  node scripts/release-artifacts.mjs verify-dir --dir DIR --version VERSION [--json]
  node scripts/release-artifacts.mjs verify-release --tag TAG --version VERSION --dir DIR
      [--expect-draft true|false] [--expect-prerelease true|false] [--expect-immutable true|false] [--json] < release.json`

async function main(argv) {
  const { command, options } = parseOptions(argv)
  if (command === 'verify-dir') {
    if (!options.dir) throw new Error('verify-dir requires --dir')
    const result = await verifyReleaseDirectory(options.dir, { version: options.version })
    if (options.json) console.log(JSON.stringify(result, null, 2))
    else if (result.ok) console.log(`[PASS] release dir ${result.version}: ${result.packageCount} tarballs, ${result.fileCount} files, all SHA-256 checks passed`)
    else {
      console.error(`[FAIL] release dir verification (${result.errors.length} errors)`)
      for (const error of result.errors) console.error(`  - ${error}`)
    }
    if (!result.ok) process.exitCode = 1
    return
  }
  if (command === 'verify-release') {
    if (!options.tag || !options.dir) throw new Error('verify-release requires --tag and --dir')
    const payload = JSON.parse(readFileSync(0, 'utf8'))
    const result = verifyReleaseJson(payload, {
      tag: options.tag,
      version: options.version,
      releaseDir: resolve(options.dir),
      expectDraft: parseOptionalBoolean(options.expectDraft),
      expectPrerelease: parseOptionalBoolean(options.expectPrerelease),
      expectImmutable: parseOptionalBoolean(options.expectImmutable),
    })
    if (options.json) console.log(JSON.stringify(result, null, 2))
    else if (result.ok) console.log(`[PASS] release ${result.tag}: ${result.assetCount} assets match local files (draft=${String(result.draft)}, prerelease=${String(result.prerelease)}, immutable=${String(result.immutable)})`)
    else {
      console.error(`[FAIL] release JSON verification (${result.errors.length} errors)`)
      for (const error of result.errors) console.error(`  - ${error}`)
    }
    if (!result.ok) process.exitCode = 1
    return
  }
  throw new Error(USAGE)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    await main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
