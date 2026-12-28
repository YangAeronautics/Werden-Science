/**
 * Release preflight for the public @werden-science packages.
 *
 * `pnpm run release:check` validates the manifests and release closure.
 * `pnpm run release:pack` additionally runs `pnpm pack` for every public
 * package, inspects the real tarballs, and writes `dist/release/<version>/`.
 *
 * This command never publishes. Publishing is a separate, authenticated step
 * documented in docs/operations/publishing.md.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import semver from 'semver'
import { listPackageEntries, readJsonOrJsonc } from './dsh-gate.mjs'
import { EXPECTED_PUBLIC_PACKAGES } from './npm-publish-plan.mjs'
import {
  DSH_BUILD_BASELINE,
  DSH_DECLARED_RANGE,
  DSH_VERIFIED_LABEL,
  DSH_VERIFIED_RANGE,
} from '../packages/core/contracts/src/dsh-compatibility.ts'

const INTERNAL_SCOPE = '@werden-science/'
const DSH_PACKAGE_PREFIX = '@deepseek-ai/dsh'
const isDshDependency = name => name === DSH_PACKAGE_PREFIX || name.startsWith(`${DSH_PACKAGE_PREFIX}-`)
const DEPENDENCY_SECTIONS = [
  'dependencies',
  'peerDependencies',
  'optionalDependencies',
  'devDependencies',
]

// An upstream LICENSE anywhere in the tree can suppress pnpm's workspace
// fallback. Keep the project MIT text separate from each upstream attribution.
const THIRD_PARTY_NOTICES = new Map([
  ['@werden-science/dsh-scansci', ['python/vendor/LICENSE', 'python/institutional/NOTICE']],
  ['@werden-science/dsh-skills', [
    'LICENSE-OpenScience', 'NOTICE-OpenScience', 'ATTRIBUTION.md',
    'SOURCES-evidence.md', 'SOURCES-graphics.md', 'SOURCES-methods.md', 'SOURCES-migration.md',
  ]],
])

function label(entry) {
  return entry?.manifest?.name ?? entry?.name ?? '(unknown package)'
}

function addDependencyErrors(errors, name, manifest, releaseNames) {
  for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const [dependency, range] of Object.entries(manifest[section] ?? {})) {
      if (!dependency.startsWith(INTERNAL_SCOPE)) continue
      if (!releaseNames.has(dependency)) {
        errors.push(`${name}: ${section}.${dependency} is not a public package in this release`)
      }
    }
  }
}

/**
 * Match the documented DSH compatibility rule:
 * - engines.dsh, when present, alone decides;
 * - otherwise every @deepseek-ai/dsh or @deepseek-ai/dsh-* peer range must match.
 */
export function checkDshCompatibility(entries, dshVersion) {
  const errors = []
  if (!semver.valid(dshVersion)) {
    return [`DSH version "${dshVersion}" is not valid SemVer`]
  }
  for (const entry of entries) {
    const manifest = entry.manifest
    if (manifest.private === true) continue
    const name = label(entry)
    const engine = manifest.engines?.dsh
    if (engine !== undefined) {
      if (typeof engine !== 'string' || !semver.validRange(engine, { includePrerelease: true })) {
        errors.push(`${name}: invalid engines.dsh range ${JSON.stringify(engine)}`)
        continue
      }
      if (!semver.satisfies(dshVersion, engine, { includePrerelease: true })) {
        errors.push(`${name}: engines.dsh "${engine}" does not include DSH ${dshVersion}`)
      }
      continue
    }
    const dshPeers = Object.entries(manifest.peerDependencies ?? {}).filter(
      ([dependency]) => dependency === DSH_PACKAGE_PREFIX || dependency.startsWith(`${DSH_PACKAGE_PREFIX}-`),
    )
    for (const [dependency, range] of dshPeers) {
      if (typeof range !== 'string' || !semver.validRange(range, { includePrerelease: true })) {
        errors.push(`${name}: invalid ${dependency} peer range ${JSON.stringify(range)}`)
        continue
      }
      if (!semver.satisfies(dshVersion, range, { includePrerelease: true })) {
        errors.push(`${name}: peer ${dependency} "${range}" does not include DSH ${dshVersion}`)
      }
    }
  }
  return errors
}

/**
 * Check release metadata before any tarballs are created. This deliberately
 * includes checks that are not part of the normal source gate because they
 * only matter when packages leave the monorepo as npm artifacts.
 */
export function checkReleaseReadiness(rootDir) {
  const errors = []
  const rootPkg = readJsonOrJsonc(join(rootDir, 'package.json'))
  const entries = listPackageEntries(rootDir)
  const publicEntries = entries.filter(entry => entry.manifest.private !== true)
  const releaseNames = new Set(publicEntries.map(entry => entry.manifest.name))

  if (!rootPkg.license) errors.push('root package.json: missing license')
  const licensePath = join(rootDir, 'LICENSE')
  const projectLicense = existsSync(licensePath) ? readFileSync(licensePath) : null
  if (!projectLicense?.length) errors.push('LICENSE: missing or empty at the repository root')
  if (rootPkg.name === 'werden-science' && (rootPkg.license !== 'MIT' || publicEntries.length !== EXPECTED_PUBLIC_PACKAGES)) {
    errors.push(`Werden Science requires the MIT license and exactly ${EXPECTED_PUBLIC_PACKAGES} public packages`)
  }
  if (publicEntries.length === 0) errors.push('no public packages found under packages/*/*')

  // Strategy B manifest policy: engines.dsh + DSH peerDependencies declare the whole 0.3 line; devDependencies
  // stay pinned to the exact build baseline. The canonical ranges live in
  // packages/core/contracts/src/dsh-compatibility.ts and are imported by both release and source gates.
  if (rootPkg.engines?.dsh !== DSH_DECLARED_RANGE) {
    errors.push(`root package.json: engines.dsh must be "${DSH_DECLARED_RANGE}", got ${JSON.stringify(rootPkg.engines?.dsh)}`)
  }

  for (const entry of publicEntries) {
    const { manifest, dir } = entry
    const name = manifest.name
    if (manifest.engines?.dsh !== DSH_DECLARED_RANGE) {
      errors.push(`${name}: engines.dsh must be "${DSH_DECLARED_RANGE}", got ${JSON.stringify(manifest.engines?.dsh)}`)
    }
    for (const [dependency, range] of Object.entries(manifest.peerDependencies ?? {})) {
      if (isDshDependency(dependency) && range !== DSH_DECLARED_RANGE) {
        errors.push(`${name}: peerDependencies["${dependency}"] must be "${DSH_DECLARED_RANGE}", got ${JSON.stringify(range)}`)
      }
    }
    for (const [dependency, range] of Object.entries(manifest.devDependencies ?? {})) {
      if (isDshDependency(dependency) && range !== DSH_BUILD_BASELINE) {
        errors.push(`${name}: devDependencies["${dependency}"] must stay pinned to build baseline "${DSH_BUILD_BASELINE}", got ${JSON.stringify(range)}`)
      }
    }
    if (manifest.version !== rootPkg.version) {
      errors.push(`${name}: version ${manifest.version ?? '(missing)'} does not match root ${rootPkg.version ?? '(missing)'}`)
    }
    if (manifest.license !== rootPkg.license) {
      errors.push(`${name}: license ${manifest.license ?? '(missing)'} does not match root ${rootPkg.license ?? '(missing)'}`)
    }
    if (manifest.publishConfig?.access !== 'public') {
      errors.push(`${name}: publishConfig.access must be "public"`)
    }
    addDependencyErrors(errors, name, manifest, releaseNames)
    for (const section of DEPENDENCY_SECTIONS) {
      for (const [dependency, range] of Object.entries(manifest[section] ?? {})) {
        if (dependency.startsWith(INTERNAL_SCOPE) && range !== 'workspace:*') {
          errors.push(`${name}: source ${section}.${dependency} must use workspace:* (found ${range})`)
        }
      }
    }

    const packageDir = join(rootDir, dir)
    const localLicense = join(packageDir, 'LICENSE')
    if (THIRD_PARTY_NOTICES.has(name) && !existsSync(localLicense)) {
      errors.push(`${name}: missing explicit project LICENSE alongside third-party notices`)
    } else if (projectLicense && existsSync(localLicense) && !readFileSync(localLicense).equals(projectLicense)) {
      errors.push(`${name}: local LICENSE differs from repository LICENSE`)
    }
    for (const notice of THIRD_PARTY_NOTICES.get(name) ?? []) {
      if (!existsSync(join(packageDir, notice))) errors.push(`${name}: missing third-party file ${notice}`)
    }
    if (!existsSync(join(packageDir, 'lib', 'index.js'))) {
      errors.push(`${name}: missing lib/index.js; run pnpm run build before release`)
    }
    if (!existsSync(join(packageDir, 'lib', 'types', 'index.d.ts'))) {
      errors.push(`${name}: missing lib/types/index.d.ts; run pnpm run build before release`)
    }
    if (manifest.dsh?.client?.platform === 'web' && !existsSync(join(packageDir, 'lib', 'client.js'))) {
      errors.push(`${name}: web client package is missing lib/client.js; run pnpm run build before release`)
    }
  }

  if (!publicEntries.some(entry => entry.manifest.dsh?.bundle?.patch)) {
    errors.push('no public package declares dsh.bundle.patch; nothing installable was found')
  }
  return errors
}

function packedFilesSet(packedFiles) {
  return new Set(packedFiles.map(file => String(file).replace(/^package\//, '')))
}

function patternPrefix(pattern) {
  const star = pattern.search(/[*?[]/)
  if (star < 0) return undefined
  return pattern.slice(0, star).replace(/\\/g, '/')
}

function exportTargets(value) {
  if (typeof value === 'string') return [value]
  if (!value || typeof value !== 'object') return []
  return Object.values(value).flatMap(exportTargets)
}

/**
 * Check the actual manifest/files read from a packed tarball, not just the
 * source checkout. Workspace ranges must already have been rewritten by pack.
 */
export function validatePackedPackage({
  sourceManifest,
  packedManifest,
  packedFiles,
  releaseNames,
  readPatch,
}) {
  const errors = []
  const name = sourceManifest.name
  const version = sourceManifest.version
  const files = packedFilesSet(packedFiles)

  for (const required of ['package.json', 'lib/index.js', 'lib/types/index.d.ts']) {
    if (!files.has(required)) errors.push(`${name}: packed tarball is missing ${required}`)
  }
  if (sourceManifest.dsh?.client?.platform === 'web' && !files.has('lib/client.js')) {
    errors.push(`${name}: packed tarball is missing lib/client.js`)
  }

  for (const section of DEPENDENCY_SECTIONS) {
    for (const [dependency, range] of Object.entries(packedManifest[section] ?? {})) {
      if (!dependency.startsWith(INTERNAL_SCOPE)) continue
      if (typeof range === 'string' && range.startsWith('workspace:')) {
        errors.push(`${name}: packed ${section}.${dependency} still uses workspace protocol`)
      }
      if (section !== 'devDependencies' && range !== version) {
        errors.push(`${name}: packed ${section}.${dependency} is ${range}, expected ${version}`)
      }
      if (!releaseNames.has(dependency)) {
        errors.push(`${name}: packed ${section}.${dependency} is not in the release set`)
      }
    }
  }

  for (const file of sourceManifest.files ?? []) {
    if (file.startsWith('!') || /[*?[]/.test(file)) continue
    const clean = file.replace(/^\.\//, '').replace(/\/$/, '')
    const present = files.has(clean) || [...files].some(path => path.startsWith(`${clean}/`))
    if (!present) errors.push(`${name}: files entry "${file}" is not in the packed tarball`)
  }

  for (const [key, value] of Object.entries(sourceManifest.exports ?? {})) {
    for (const target of exportTargets(value)) {
      if (target.includes('*')) {
        const prefix = target.replace(/^\.\//, '').split('*')[0]
        if (![...files].some(path => path.startsWith(prefix))) {
          errors.push(`${name}: export ${key} pattern "${target}" has no packed files`)
        }
        continue
      }
      const clean = target.replace(/^\.\//, '')
      if (!files.has(clean)) errors.push(`${name}: export ${key} target "${target}" is not packed`)
    }
  }

  const bundlePatch = sourceManifest.dsh?.bundle?.patch
  if (bundlePatch) {
    const patches = Array.isArray(bundlePatch) ? bundlePatch : [bundlePatch]
    const patchText = []
    for (const patch of patches) {
      const clean = String(patch).replace(/^\.\//, '')
      if (!files.has(clean)) {
        errors.push(`${name}: bundle patch "${patch}" is not packed`)
        continue
      }
      if (readPatch) patchText.push(readPatch(clean))
    }
    const internalReferences = new Set(
      patchText
        .join('\n')
        .matchAll(/name:\s*['"](@werden-science\/[^'"]+)['"]/g)
        .map(match => match[1]),
    )
    for (const reference of internalReferences) {
      if (reference === name) continue
      if (packedManifest.dependencies?.[reference] !== version) {
        errors.push(`${name}: patch references ${reference}, but the bundle does not depend on ${reference}@${version}`)
      }
    }
  }

  return errors
}

function pnpmInvocation(args) {
  const execPath = process.env.npm_execpath
  if (execPath && /\.(?:c?m?js)$/i.test(execPath)) {
    return { command: process.execPath, args: [execPath, ...args], shell: false }
  }
  if (execPath) {
    return { command: execPath, args, shell: false }
  }
  return {
    command: process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    args,
    shell: process.platform === 'win32',
  }
}

function runPnpm(args, cwd) {
  const invocation = pnpmInvocation(args)
  return spawnSync(invocation.command, invocation.args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    maxBuffer: 64 * 1024 * 1024,
    shell: invocation.shell,
  })
}

function parsePackJson(stdout) {
  const text = String(stdout).trim()
  try {
    return JSON.parse(text)
  } catch (_) {
    // pnpm may put progress output before the final JSON object.
  }
  const candidates = [...text.matchAll(/(?:^|\r?\n)(\{)/g)].map(match => match.index + match[0].lastIndexOf('{'))
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    try {
      const result = JSON.parse(text.slice(candidates[index]))
      if (result && typeof result.filename === 'string') return result
    } catch (_) {
      // Try an earlier JSON object line.
    }
  }
  throw new Error(`pnpm pack did not return a JSON object. Output: ${text.slice(0, 800)}`)
}

/**
 * On Windows, prefer the bsdtar shipped in System32: GNU tar from Git Bash/MSYS treats `C:\\...` as a
 * remote `host:path` and fails with "Cannot connect to C: resolve failed". Elsewhere use PATH `tar`.
 */
export function tarCommand(env = process.env, platform = process.platform) {
  if (platform !== 'win32') return 'tar'
  const systemTar = join(env.SystemRoot ?? env.windir ?? 'C:\\Windows', 'System32', 'tar.exe')
  return existsSync(systemTar) ? systemTar : 'tar'
}

function readTar(tarball, member) {
  const args = member === undefined ? ['-tf', tarball] : ['-xOf', tarball, member]
  const result = spawnSync(tarCommand(), args, { maxBuffer: 16 * 1024 * 1024 })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`tar could not read ${member ?? 'file list'} from ${tarball}: ${String(result.stderr).trim()}`)
  }
  return result.stdout
}

// Inspect the archive itself, not pnpm's JSON summary or a source directory.
export function inspectReleaseArchive(tarball, rootDir, entry) {
  const errors = []
  const name = entry.manifest.name
  const members = readTar(tarball).toString('utf8').split(/\r?\n/).filter(Boolean)
  for (const member of members) {
    if (/(?:^|\/)__pycache__(?:\/|$)|\.pyc$/i.test(member.replaceAll('\\', '/'))) {
      errors.push(`${name}: forbidden Python cache in tarball: ${member}`)
    }
  }
  for (const file of ['LICENSE', ...(THIRD_PARTY_NOTICES.get(name) ?? [])]) {
    const member = `package/${file}`
    if (members.filter(path => path === member).length !== 1) {
      errors.push(`${name}: expected exactly one ${member} in tarball`)
      continue
    }
    const source = file === 'LICENSE' ? join(rootDir, file) : join(rootDir, entry.dir, file)
    const expected = readFileSync(source)
    if (!expected.length || !readTar(tarball, member).equals(expected)) {
      errors.push(`${name}: ${member} does not match ${file === 'LICENSE' ? 'repository LICENSE' : 'third-party source'}`)
    }
  }
  return { errors, members }
}

/**
 * Pack every public package into a fresh `<out>/<version>/` directory and
 * validate the tarball manifests and file lists. Returns the manifest written
 * there, or an error list. The destination is removed first; it is confined
 * to `<repo>/dist/release` unless an explicit --out is supplied.
 */
export function packRelease(rootDir, { outDir } = {}) {
  const rootPkg = readJsonOrJsonc(join(rootDir, 'package.json'))
  const entries = listPackageEntries(rootDir).filter(entry => entry.manifest.private !== true)
  const releaseNames = new Set(entries.map(entry => entry.manifest.name))
  const outputRoot = outDir ? resolve(outDir) : join(rootDir, 'dist', 'release')
  const releaseDir = join(outputRoot, rootPkg.version)
  const rootAbs = resolve(rootDir)

  if (releaseDir === rootAbs || releaseDir === dirname(rootAbs)) {
    throw new Error(`refusing to replace unsafe release directory: ${releaseDir}`)
  }
  if (!outDir && !resolve(releaseDir).startsWith(`${rootAbs}${sep}`)) {
    throw new Error(`default release directory escaped the repository: ${releaseDir}`)
  }

  rmSync(releaseDir, { recursive: true, force: true })
  mkdirSync(releaseDir, { recursive: true })
  const errors = []
  const packages = []

  for (const entry of entries) {
    const { manifest, dir } = entry
    const packageDir = join(rootDir, dir)
    const result = runPnpm(['pack', '--json', '--pack-destination', releaseDir], packageDir)
    if (result.error || result.status !== 0) {
      const detail = [result.error?.message, result.stderr, result.stdout]
        .filter(part => typeof part === 'string' && part.trim().length > 0)
        .join('\n')
        .trim()
      errors.push(`${manifest.name}: pnpm pack failed: ${detail.slice(0, 1200)}`)
      continue
    }
    let packed
    try {
      packed = parsePackJson(result.stdout)
    } catch (error) {
      errors.push(`${manifest.name}: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    const tarball = isAbsolute(packed.filename) ? packed.filename : resolve(packageDir, packed.filename)
    if (!existsSync(tarball)) {
      errors.push(`${manifest.name}: pnpm pack reported a missing file ${tarball}`)
      continue
    }
    let packedManifest
    let packedFiles
    let patchTexts
    try {
      const archive = inspectReleaseArchive(tarball, rootDir, entry)
      errors.push(...archive.errors)
      packedFiles = archive.members
      packedManifest = JSON.parse(readTar(tarball, 'package/package.json').toString('utf8'))
      patchTexts = new Map()
      const patchSpec = manifest.dsh?.bundle?.patch
      for (const patch of Array.isArray(patchSpec) ? patchSpec : patchSpec ? [patchSpec] : []) {
        const clean = String(patch).replace(/^\.\//, '')
        patchTexts.set(clean, readTar(tarball, `package/${clean}`).toString('utf8'))
      }
    } catch (error) {
      errors.push(`${manifest.name}: cannot inspect packed tarball: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    const packedErrors = validatePackedPackage({
      sourceManifest: manifest,
      packedManifest,
      packedFiles,
      releaseNames,
      readPatch: file => patchTexts.get(file) ?? '',
    })
    errors.push(...packedErrors)
    packages.push({
      name: manifest.name,
      version: manifest.version,
      directory: dir,
      tarball: relative(releaseDir, tarball).replaceAll('\\', '/'),
      sha256: createHash('sha256').update(readFileSync(tarball)).digest('hex'),
      size: statSync(tarball).size,
      dependencies: packedManifest.dependencies ?? {},
    })
  }

  packages.sort((left, right) => left.name.localeCompare(right.name))
  if (errors.length > 0) return { errors, releaseDir, manifest: null }

  const manifest = {
    schemaVersion: 1,
    name: rootPkg.name,
    version: rootPkg.version,
    generatedAt: new Date().toISOString(),
    repository: rootPkg.repository?.url ?? null,
    commit: process.env.GITHUB_SHA ?? null,
    dsh: rootPkg.engines?.dsh ?? null,
    node: rootPkg.engines?.node ?? null,
    packages,
  }
  writeFileSync(join(releaseDir, 'release-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  writeFileSync(
    join(releaseDir, 'SHA256SUMS'),
    `${packages.map(pkg => `${pkg.sha256}  ${pkg.tarball}`).join('\n')}\n`,
    'utf8',
  )
  return { errors: [], releaseDir, manifest }
}

// pnpm 10 forwards the literal `--` of `pnpm run release:check -- --dsh x` to the script, after
// any arguments fixed in package.json (`release:pack` => `--pack -- --dsh x`). Skip exactly one
// such separator; everything else, including a second `--`, stays an unknown argument.
export function parseReleaseArgs(argv) {
  const options = { pack: false, json: false, dsh: undefined, out: undefined }
  let separatorSeen = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--' && !separatorSeen) separatorSeen = true
    else if (arg === '--pack') options.pack = true
    else if (arg === '--json') options.json = true
    else if (arg === '--dsh' || arg === '--out') {
      const value = argv[index + 1]
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a value`)
      options[arg.slice(2)] = value
      index += 1
    } else if (arg.startsWith('--dsh=') || arg.startsWith('--out=')) {
      const separator = arg.indexOf('=')
      options[arg.slice(2, separator)] = arg.slice(separator + 1)
    } else {
      throw new Error(`unknown argument: ${arg}`)
    }
  }
  return options
}

async function main() {
  const options = parseReleaseArgs(process.argv.slice(2))
  const rootDir = resolve(import.meta.dirname, '..')
  const rootPkg = readJsonOrJsonc(join(rootDir, 'package.json'))
  const entries = listPackageEntries(rootDir).filter(entry => entry.manifest.private !== true)
  const manifestErrors = checkReleaseReadiness(rootDir)
  const dshErrors = options.dsh ? checkDshCompatibility(entries, options.dsh) : []
  const readabilityErrors = [...manifestErrors, ...dshErrors]

  if (options.json) {
    console.log(JSON.stringify({
      ok: readabilityErrors.length === 0,
      version: rootPkg.version,
      packages: entries.length,
      declaredDsh: rootPkg.engines?.dsh ?? null,
      testedDsh: options.dsh ?? null,
      errors: readabilityErrors,
    }, null, 2))
  } else if (readabilityErrors.length > 0) {
    console.error(`[FAIL] release preflight (${entries.length} public packages, ${rootPkg.version})`)
    for (const error of readabilityErrors) console.error(`  - ${error}`)
  } else {
    console.log(`[PASS] release manifests: ${entries.length} public packages at ${rootPkg.version}`)
    console.log(`       declared DSH range: ${rootPkg.engines?.dsh ?? '(none)'}`)
    console.log(`       verified DSH range: ${DSH_VERIFIED_LABEL} (${DSH_VERIFIED_RANGE}); build baseline ${DSH_BUILD_BASELINE}`)
    if (options.dsh) {
      const verified = semver.valid(options.dsh) && semver.satisfies(options.dsh, DSH_VERIFIED_RANGE, { includePrerelease: true })
      console.log(`       DSH ${options.dsh}: all published package manifests accept it (${verified ? 'verified range' : 'declared range, unverified — runtime notice expected'})`)
    } else console.log('       pass --dsh <version> to verify the DSH compatibility rule')
  }

  if (readabilityErrors.length > 0) {
    process.exitCode = 1
    return
  }
  if (!options.pack) return

  const packed = packRelease(rootDir, { outDir: options.out })
  if (packed.errors.length > 0) {
    console.error(`[FAIL] packed release validation (${packed.errors.length} errors)`)
    for (const error of packed.errors) console.error(`  - ${error}`)
    process.exitCode = 1
    return
  }
  console.log(`[PASS] packed ${packed.manifest.packages.length} packages into ${packed.releaseDir}`)
  console.log(`       manifest: ${join(packed.releaseDir, 'release-manifest.json')}`)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    await main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
