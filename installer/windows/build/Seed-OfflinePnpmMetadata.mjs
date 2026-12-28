#!/usr/bin/env node
// Writes pnpm-meta-v1 mirrors for unpublished Release tarballs into an offline cache.
// pnpm --offline resolves @werden-science/*@0.3.0 from registry metadata; those
// versions are not on npm, so the installer payload must ship the mirrors.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'

const releaseDir = process.argv[2]
const cacheDir = process.argv[3]
if (!releaseDir || !cacheDir) {
  console.error('usage: Seed-OfflinePnpmMetadata.mjs <releaseDir> <cacheDir>')
  process.exit(2)
}

const registryDir = 'https%3A+registry.npmjs.org'

function readPackageJson(tgz) {
  const tmp = join(tmpdir(), 'werden-meta-' + Math.random().toString(16).slice(2))
  mkdirSync(tmp, { recursive: true })
  execFileSync('tar', ['-xf', tgz, '-C', tmp, 'package/package.json'])
  return JSON.parse(readFileSync(join(tmp, 'package', 'package.json'), 'utf8'))
}

function encodeMirror(pkg) {
  const headers = JSON.stringify({
    etag: `"werden-offline-${pkg.version}"`,
    modified: new Date().toISOString(),
  })
  const manifest = {
    name: pkg.name,
    version: pkg.version,
    dependencies: pkg.dependencies ?? {},
    peerDependencies: pkg.peerDependencies ?? {},
    dist: pkg.dist,
  }
  const fragment = Buffer.from(JSON.stringify(manifest), 'utf8')
  const index = {
    name: pkg.name,
    distTags: { latest: pkg.version },
    versions: [[pkg.version, 0, fragment.length]],
  }
  const indexJson = JSON.stringify(index)
  const lead = Buffer.from(
    `pnpm-meta-v1 ${Buffer.byteLength(headers)} ${Buffer.byteLength(indexJson)}\n${headers}${indexJson}`,
    'utf8',
  )
  return Buffer.concat([lead, fragment])
}

const destDir = join(cacheDir, 'v12', 'metadata', registryDir, '@werden-science')
mkdirSync(destDir, { recursive: true })
const tarballs = readdirSync(releaseDir).filter((name) => name.endsWith('.tgz'))
if (tarballs.length === 0) {
  throw new Error(`no tarballs in ${releaseDir}`)
}
for (const file of tarballs) {
  const tgz = join(releaseDir, file)
  const buf = readFileSync(tgz)
  const pkg = readPackageJson(tgz)
  const unscoped = pkg.name.split('/')[1]
  pkg.dist = {
    shasum: createHash('sha1').update(buf).digest('hex'),
    integrity: 'sha512-' + createHash('sha512').update(buf).digest('base64'),
    tarball: `https://registry.npmjs.org/${pkg.name}/-/${unscoped}-${pkg.version}.tgz`,
  }
  writeFileSync(join(destDir, `${pkg.name.split('/')[1]}.jsonl`), encodeMirror(pkg))
}
console.log(`SEEDED_OK packages=${tarballs.length} cache=${cacheDir}`)
