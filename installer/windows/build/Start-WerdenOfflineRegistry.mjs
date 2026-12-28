#!/usr/bin/env node
// Serves unpublished Release tarballs as a local npm registry so pnpm 11 stores
// registry package IDs (@scope/name@version) instead of file: keys.
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'

const releaseDir = process.argv[2]
const port = Number(process.argv[3] || '4873')
if (!releaseDir || !Number.isInteger(port) || port <= 0) {
  console.error('usage: Start-WerdenOfflineRegistry.mjs <releaseDir> [port]')
  process.exit(2)
}

function readPackageJson(tgz) {
  const tmp = join(tmpdir(), 'werden-reg-' + Math.random().toString(16).slice(2))
  mkdirSync(tmp, { recursive: true })
  execFileSync('tar', ['-xf', tgz, '-C', tmp, 'package/package.json'])
  return JSON.parse(readFileSync(join(tmp, 'package', 'package.json'), 'utf8'))
}

const packages = new Map()
for (const file of readdirSync(releaseDir).filter((name) => name.endsWith('.tgz'))) {
  const tgz = join(releaseDir, file)
  const buf = readFileSync(tgz)
  const pkg = readPackageJson(tgz)
  const unscoped = pkg.name.split('/')[1]
  packages.set(pkg.name, {
    pkg,
    buf,
    shasum: createHash('sha1').update(buf).digest('hex'),
    integrity: 'sha512-' + createHash('sha512').update(buf).digest('base64'),
    tarballPath: `/${pkg.name}/-/${unscoped}-${pkg.version}.tgz`,
  })
}

const server = createServer((req, res) => {
  const url = decodeURIComponent(req.url || '/')
  if (url === '/' || url === '/-/ping') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"ok":true}')
    return
  }
  for (const [name, info] of packages) {
    if (url === `/${name}` || url === `/${encodeURIComponent(name)}`) {
      const body = {
        name,
        'dist-tags': { latest: info.pkg.version },
        versions: {
          [info.pkg.version]: {
            ...info.pkg,
            dist: {
              shasum: info.shasum,
              integrity: info.integrity,
              tarball: `http://127.0.0.1:${port}${info.tarballPath}`,
            },
          },
        },
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
      return
    }
    if (url === info.tarballPath) {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      res.end(info.buf)
      return
    }
  }
  res.writeHead(404, { 'content-type': 'application/json' })
  res.end('{"error":"not_found"}')
})

server.listen(port, '127.0.0.1', () => {
  console.log(`REGISTRY_OK port=${port} packages=${packages.size}`)
})
