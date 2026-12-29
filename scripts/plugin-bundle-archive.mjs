#!/usr/bin/env node
// Inspects a GitHub tag archive of the prebuilt Werden Science distribution tree without extracting it.
// Usage:
//   node scripts/plugin-bundle-archive.mjs inspect --archive <tgz> --release-manifest <release-manifest.json>
//     [--metadata <plugin-bundle.json>] [--licenses <THIRD-PARTY-LICENSES.txt>]
// Fails unless the archive is the self-contained @werden-science/dsh-science bundle built from that release manifest.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'

export const ENTRY_PACKAGE = '@werden-science/dsh-science'
const LICENSE_RE = /^(licen[cs]e|copying)(\.(md|txt|rst))?$/i

export function pluginBundleFileName(version) {
  return `werden-science-bundle-${version}.tgz`
}

function cString(buf, start, length) {
  const slice = buf.subarray(start, start + length)
  const end = slice.indexOf(0)
  return slice.subarray(0, end === -1 ? slice.length : end).toString('utf8')
}

function octal(buf, start, length) {
  const text = cString(buf, start, length).trim()
  if (!text) return 0
  if (!/^[0-7]+$/.test(text)) throw new Error(`invalid tar number: ${text}`)
  return Number.parseInt(text, 8)
}

function paxPath(body) {
  let offset = 0
  let found = null
  while (offset < body.length) {
    const space = body.indexOf(0x20, offset)
    if (space === -1) break
    const length = Number.parseInt(body.subarray(offset, space).toString('ascii'), 10)
    if (!Number.isSafeInteger(length) || length <= 0) throw new Error('invalid pax header')
    const record = body.subarray(space + 1, offset + length - 1).toString('utf8')
    if (record.startsWith('path=')) found = record.slice(5)
    offset += length
  }
  return found
}

/** Walk regular files of an uncompressed tar. Rejects links and unsafe paths. */
export function walkTar(tar, visit) {
  let offset = 0
  let nextPath = null
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    if (header.every(byte => byte === 0)) return
    const size = octal(header, 124, 12)
    const type = String.fromCharCode(header[156] || 0x30)
    const bodyStart = offset + 512
    if (bodyStart + size > tar.length) throw new Error('truncated tar entry')
    const body = tar.subarray(bodyStart, bodyStart + size)
    offset = bodyStart + Math.ceil(size / 512) * 512
    if (type === 'g') continue
    if (type === 'x') { nextPath = paxPath(body); continue }
    if (type === 'L') { nextPath = cString(body, 0, body.length); continue }
    const prefix = cString(header, 345, 155)
    const name = cString(header, 0, 100)
    const path = nextPath ?? (prefix ? `${prefix}/${name}` : name)
    nextPath = null
    if (path.startsWith('/') || path.includes('\\') || path.split('/').includes('..')) throw new Error(`unsafe tar path: ${path}`)
    if (type === '5') continue
    if (type !== '0') throw new Error(`unsupported tar entry type ${type}: ${path}`)
    visit(path, body)
  }
  throw new Error('tar archive has no end marker')
}

function packageDirOf(rel) {
  const match = /^((?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/@.][^/]*)\/([^/]+)$/.exec(rel)
  return match ? { dir: match[1], file: match[2] } : null
}

export function inspectPluginBundleArchive(archiveBytes, releaseManifestBytes) {
  const release = JSON.parse(releaseManifestBytes.toString('utf8'))
  const manifestSha256 = createHash('sha256').update(releaseManifestBytes).digest('hex')
  const version = release.version
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(-next\.\d{8}(\.\d+)?)?$/.test(version)) {
    throw new Error(`release manifest has no valid release version: ${version}`)
  }
  const tar = gunzipSync(archiveBytes, { maxOutputLength: 2 * 1024 * 1024 * 1024 })
  let root = null
  const top = new Map()
  const packages = new Map()
  walkTar(tar, (path, body) => {
    const slash = path.indexOf('/')
    if (slash <= 0) throw new Error(`archive entry outside a single root directory: ${path}`)
    const head = path.slice(0, slash)
    root ??= head
    if (head !== root) throw new Error(`archive has more than one root directory: ${head}`)
    const rel = path.slice(slash + 1)
    if (rel === 'package.json' || rel === 'github-bundle-source.json') top.set(rel, JSON.parse(body.toString('utf8')))
    const owned = packageDirOf(rel)
    if (!owned) return
    const isManifest = owned.file === 'package.json'
    const isLicense = LICENSE_RE.test(owned.file)
    if (!isManifest && !isLicense) return
    const entry = packages.get(owned.dir) ?? { manifest: null, license: null }
    if (isManifest) entry.manifest = JSON.parse(body.toString('utf8'))
    else entry.license ??= body.toString('utf8')
    packages.set(owned.dir, entry)
  })

  const pkg = top.get('package.json')
  const source = top.get('github-bundle-source.json')
  if (!pkg || pkg.name !== ENTRY_PACKAGE || pkg.version !== version) {
    throw new Error(`archive root is not ${ENTRY_PACKAGE}@${version}`)
  }
  if (!pkg.dsh?.bundle?.patch) throw new Error('archive root declares no dsh.bundle')
  if (pkg.engines?.dsh !== release.dsh) throw new Error(`archive engines.dsh ${pkg.engines?.dsh} != release ${release.dsh}`)
  if (!source || source.version !== version || source.entry !== ENTRY_PACKAGE) throw new Error('archive has no matching github-bundle-source.json')
  if (source.source?.manifestSha256 !== manifestSha256) throw new Error('archive was not built from this release manifest')
  if (source.source?.commit !== release.commit) throw new Error('archive source commit differs from the release manifest')
  if (source.target?.os !== 'win32' || source.target?.cpu !== 'x64') throw new Error('archive is not a win32-x64 bundle')

  const bundled = new Set(pkg.bundleDependencies ?? pkg.bundledDependencies ?? [])
  for (const name of Object.keys(pkg.dependencies ?? {})) {
    if (!bundled.has(name)) throw new Error(`dependency ${name} is not bundled`)
    if (!packages.get(`node_modules/${name}`)?.manifest) throw new Error(`bundled dependency ${name} is missing`)
  }
  for (const item of release.packages ?? []) {
    if (item.name === ENTRY_PACKAGE) continue
    const inner = packages.get(`node_modules/${item.name}`)?.manifest
    if (!inner || inner.version !== item.version) throw new Error(`internal package ${item.name}@${item.version} is missing from the archive`)
  }

  const thirdParty = new Map()
  for (const { manifest, license } of packages.values()) {
    if (!manifest?.name || !manifest.version || manifest.name.startsWith('@werden-science/')) continue
    const id = `${manifest.name}@${manifest.version}`
    if (!thirdParty.has(id) || (!thirdParty.get(id).license && license)) thirdParty.set(id, { manifest, license })
  }

  return {
    metadata: {
      schema: 'werden-science-plugin-bundle/v1',
      name: ENTRY_PACKAGE,
      version,
      tag: `v${version}`,
      file: pluginBundleFileName(version),
      bytes: archiveBytes.length,
      sha256: createHash('sha256').update(archiveBytes).digest('hex'),
      integrity: `sha512-${createHash('sha512').update(archiveBytes).digest('base64')}`,
      dsh: release.dsh,
      sourceCommit: release.commit,
      releaseManifestSha256: manifestSha256,
    },
    thirdParty: [...thirdParty.entries()].sort(([a], [b]) => a.localeCompare(b)),
  }
}

export function renderThirdPartyLicenses(thirdParty) {
  const lines = [
    'THIRD-PARTY SOFTWARE NOTICES — Werden Science offline installer',
    'Generated from the prebuilt distribution bundle (win32-x64). Werden Science packages are listed in NOTICE-WerdenScience.txt.',
    '',
  ]
  const missing = []
  for (const [id, { manifest, license }] of thirdParty) {
    const repository = (manifest.repository && (manifest.repository.url || manifest.repository)) || '-'
    lines.push('='.repeat(78), id, `License: ${manifest.license || '(not declared)'}`, `Repository: ${repository}`, '')
    if (license) lines.push(license.trim(), '')
    else { lines.push('(No license file in package; see declared license above.)', ''); missing.push(id) }
  }
  return { text: lines.join('\n'), missing }
}

function main(argv) {
  const [command, ...rest] = argv
  const args = {}
  for (let i = 0; i < rest.length; i += 2) {
    if (!rest[i].startsWith('--') || rest[i + 1] === undefined) throw new Error(`invalid argument ${rest[i]}`)
    args[rest[i].slice(2)] = rest[i + 1]
  }
  if (command !== 'inspect' || !args.archive || !args['release-manifest']) {
    throw new Error('usage: plugin-bundle-archive.mjs inspect --archive <tgz> --release-manifest <json> [--metadata <out>] [--licenses <out>]')
  }
  const { metadata, thirdParty } = inspectPluginBundleArchive(readFileSync(args.archive), readFileSync(args['release-manifest']))
  if (args.metadata) writeFileSync(args.metadata, `${JSON.stringify(metadata, null, 2)}\n`)
  let missing = []
  if (args.licenses) {
    if (thirdParty.length === 0) throw new Error('archive contains no third-party packages')
    const rendered = renderThirdPartyLicenses(thirdParty)
    writeFileSync(args.licenses, rendered.text)
    missing = rendered.missing
  }
  console.log(JSON.stringify({ ...metadata, thirdParty: thirdParty.length, missingLicenses: missing }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(`plugin-bundle-archive: ${error.message}`)
    process.exit(1)
  }
}
