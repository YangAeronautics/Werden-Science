#!/usr/bin/env node
/**
 * Download the exact registry archives required by a release pack for the offline
 * prebuilt-bundle tool. Archives are pinned by the SHA-512 integrity in pnpm-lock.yaml;
 * each file is stored as <sha512-hex>.tgz under --vendor-dir and verified before use.
 *
 * This script only reads the release pack/lockfile/source identity and writes inside
 * --vendor-dir. It never runs package lifecycle scripts and never modifies inputs.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const sha512Base64 = data => `sha512-${createHash('sha512').update(data).digest('base64')}`
const sha512Hex = data => createHash('sha512').update(data).digest('hex')
const sha256 = data => createHash('sha256').update(data).digest('hex')
const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms))

function parseCli() {
  const names = ['release-dir', 'source-commit', 'manifest-sha256', 'lock-file', 'lock-sha256', 'dsh-range',
    'compile-baseline', 'source-git-dir', 'vendor-dir', 'registry', 'concurrency', 'out', 'retries']
  const { values } = parseArgs({ options: Object.fromEntries(names.map(key => [key, { type: 'string' }])) })
  const required = ['release-dir', 'source-commit', 'manifest-sha256', 'lock-file', 'lock-sha256', 'dsh-range',
    'compile-baseline', 'source-git-dir', 'vendor-dir']
  for (const key of required) if (!values[key]) throw new Error(`missing --${key}`)
  return values
}

function runPlan(values) {
  const script = resolve(import.meta.dirname, 'github-bundle-delivery.mjs')
  const args = [
    script, '--plan',
    '--release-dir', resolve(values['release-dir']),
    '--source-commit', values['source-commit'],
    '--manifest-sha256', values['manifest-sha256'],
    '--lock-file', resolve(values['lock-file']),
    '--lock-sha256', values['lock-sha256'],
    '--dsh-range', values['dsh-range'],
    '--compile-baseline', values['compile-baseline'],
    '--source-git-dir', resolve(values['source-git-dir']),
  ]
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`bundle plan failed: ${(result.stderr || result.stdout || '').trim().slice(0, 1200)}`)
  let parsed
  try {
    parsed = JSON.parse(result.stdout)
  } catch (error) {
    throw new Error(`bundle plan output is not JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!parsed || !Array.isArray(parsed.archives)) throw new Error('bundle plan missing archives list')
  return parsed
}

function safeArchive(value) {
  if (!value || typeof value.name !== 'string' || typeof value.version !== 'string' ||
    typeof value.integrity !== 'string' || typeof value.file !== 'string') {
    throw new Error('bundle plan has an invalid archive record')
  }
  if (!/^sha512-[A-Za-z0-9+/]{86}==$/.test(value.integrity)) throw new Error(`invalid integrity for ${value.name}@${value.version}`)
  if (!/^[0-9a-f]{128}\.tgz$/.test(value.file)) throw new Error(`invalid vendor filename for ${value.name}@${value.version}`)
  if (Buffer.from(value.integrity.slice(7), 'base64').toString('hex') + '.tgz' !== value.file) {
    throw new Error(`vendor filename does not match integrity for ${value.name}@${value.version}`)
  }
  return { name: value.name, version: value.version, integrity: value.integrity, file: value.file }
}

async function fetchWithRetry(url, options, attempts, label) {
  let lastError
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(120000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`)
      return response
    } catch (error) {
      lastError = error
      if (attempt + 1 < attempts) await sleep(1000 * (2 ** attempt))
    }
  }
  const message = lastError instanceof Error ? lastError.message : String(lastError)
  throw new Error(`fetch ${label} failed after ${attempts} attempts: ${message}`)
}

function isRegularFile(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return false
  if (!stat.isFile() || stat.nlink !== 1) throw new Error(`vendor path is not a regular file: ${path}`)
  return true
}

async function fetchArchive(archive, values, registry) {
  const encodedName = archive.name.startsWith('@')
    ? '@' + encodeURIComponent(archive.name.slice(1))
    : encodeURIComponent(archive.name)
  const metadataUrl = `${registry}/${encodedName}/${encodeURIComponent(archive.version)}`
  const metadataResponse = await fetchWithRetry(metadataUrl, {
    headers: { accept: 'application/json', 'user-agent': 'werden-science-release-vendor/1.0' },
  }, 4, `${archive.name}@${archive.version} metadata`)
  let metadata
  try {
    metadata = await metadataResponse.json()
  } catch (error) {
    throw new Error(`invalid npm metadata JSON for ${archive.name}@${archive.version}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const tarball = metadata?.dist?.tarball
  const metadataIntegrity = metadata?.dist?.integrity
  if (typeof tarball !== 'string' || !/^https:\/\//.test(tarball)) {
    throw new Error(`npm metadata has no HTTPS tarball URL for ${archive.name}@${archive.version}`)
  }
  if (typeof metadataIntegrity === 'string' && metadataIntegrity !== archive.integrity) {
    throw new Error(`npm metadata integrity differs from lockfile for ${archive.name}@${archive.version}`)
  }
  const registryUrl = new URL(registry)
  const tarballUrl = new URL(tarball)
  if (tarballUrl.protocol !== 'https:' || tarballUrl.hostname !== registryUrl.hostname) {
    throw new Error(`unexpected tarball host for ${archive.name}@${archive.version}: ${tarballUrl.hostname}`)
  }
  const tarballResponse = await fetchWithRetry(tarballUrl.href, {
    headers: { 'user-agent': 'werden-science-release-vendor/1.0' },
  }, 4, `${archive.name}@${archive.version} tarball`)
  const data = Buffer.from(await tarballResponse.arrayBuffer())
  if (!data.length) throw new Error(`empty tarball for ${archive.name}@${archive.version}`)
  if (sha512Base64(data) !== archive.integrity || sha512Hex(data) + '.tgz' !== archive.file) {
    throw new Error(`tarball hash mismatch for ${archive.name}@${archive.version}`)
  }
  const target = join(values['vendor-dir'], archive.file)
  const temp = join(values['vendor-dir'], `.${archive.file}.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`)
  try {
    writeFileSync(temp, data, { flag: 'wx' })
    renameSync(temp, target)
  } finally {
    rmSync(temp, { force: true })
  }
  return data.length
}

function verifyExisting(archive, vendorDir) {
  const path = join(vendorDir, archive.file)
  if (!isRegularFile(path)) return false
  const data = readFileSync(path)
  if (sha512Base64(data) !== archive.integrity || sha512Hex(data) + '.tgz' !== archive.file) {
    throw new Error(`existing vendor archive hash mismatch: ${archive.name}@${archive.version}`)
  }
  return true
}

async function main() {
  const values = parseCli()
  const vendorDir = resolve(values['vendor-dir'])
  const existingStat = lstatSync(vendorDir, { throwIfNoEntry: false })
  if (existingStat && (!existingStat.isDirectory() || existingStat.isSymbolicLink())) {
    throw new Error(`vendor path must be a real directory: ${vendorDir}`)
  }
  mkdirSync(vendorDir, { recursive: true })
  const registry = (values.registry ?? 'https://registry.npmjs.org').replace(/\/+$/, '')
  const parsedRegistry = new URL(registry)
  if (parsedRegistry.protocol !== 'https:') throw new Error('--registry must use https')
  const concurrency = Math.max(1, Math.min(16, Number.parseInt(values.concurrency ?? '6', 10) || 6))
  const attempts = Math.max(1, Math.min(8, Number.parseInt(values.retries ?? '4', 10) || 4))
  const plan = runPlan(values)
  const archives = plan.archives.map(safeArchive)
  let downloaded = 0
  let cached = 0
  let downloadedBytes = 0
  let next = 0
  async function worker() {
    for (;;) {
      const index = next
      next += 1
      if (index >= archives.length) return
      const archive = archives[index]
      if (verifyExisting(archive, vendorDir)) {
        cached += 1
        continue
      }
      downloadedBytes += await fetchArchive(archive, { ...values, 'vendor-dir': vendorDir }, registry)
      downloaded += 1
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, archives.length) }, () => worker()))
  const summary = {
    schemaVersion: 1,
    kind: 'werden-science-bundle-vendor',
    generatedAt: new Date().toISOString(),
    vendorDir,
    registry,
    target: plan.target ?? null,
    archives: archives.length,
    skipped: Array.isArray(plan.skipped) ? plan.skipped.length : 0,
    downloaded,
    cached,
    downloadedBytes,
  }
  if (values.out) {
    const out = resolve(values.out)
    mkdirSync(resolve(out, '..'), { recursive: true })
    writeFileSync(out, JSON.stringify(summary, null, 2) + '\n', 'utf8')
  }
  console.log(JSON.stringify(summary, null, 2))
}

main().catch(error => {
  console.error(`github-bundle-vendor: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
