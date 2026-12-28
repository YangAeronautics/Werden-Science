#!/usr/bin/env node
/**
 * Build a fresh, self-contained, prebuilt Git source tree from a release:pack directory.
 *
 * Input: release-manifest.json, SHA256SUMS, the 26 packed tarballs, a pinned pnpm lockfile
 * and an offline directory of the lockfile's registry archives. Nothing from the input
 * is executed or modified. Output must be a new directory outside the inputs.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import yaml from 'js-yaml'
import semver from 'semver'
import { check, checkRuntime, entry, host, internal, layout, planRuntime, target, validateName } from './github-bundle-runtime.mjs'

const toolIdentity = {
  name: 'github-bundle-delivery-compat',
  version: '1.0.0-compat.20261222',
  base: 'github-bundle-delivery@7141c123efcc9fffd03e08af0f1bf5d372c62368+compat-range-baseline-separation',
}
const repository = 'git+https://github.com/YangAeronautics/Werden-Science.git'
const licenseHash = '38e14fbf4936b42ae16c1fe549f395718bc2c95e8b92cd8a63ca855b8b6df702'
const sha = data => createHash('sha256').update(data).digest('hex')
const text = buffer => new TextDecoder('utf-8', { fatal: true }).decode(buffer).replaceAll('\r\n', '\n')
const inside = (parent, file) => {
  const rel = relative(parent, file)
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

const sourcePackages = {
  science: 'bundle/science', account: 'account/core', agents: 'core/agents', bridge: 'core/bridge',
  calc: 'global/calc', 'compute-ssh': 'experiment/compute-ssh', contracts: 'core/contracts', 'plugin-market': 'core/plugin-market',
  experiment: 'experiment/core', 'figure-studio': 'experiment/figure-studio', forum: 'community/forum', ideation: 'ideation/core',
  insights: 'global/insights', 'insights-view': 'client/insights-view', knowledge: 'global/knowledge',
  literature: 'literature/core', manuscript: 'manuscript/core', math: 'math/core',
  'resume-session': 'core/resume-session', 'retrieval-digup': 'retrieval/digup', scansci: 'literature/scansci',
  skills: 'core/skills', 'topic-sources': 'core/topic-sources', 'ui-kit': 'client/ui-kit',
  workbench: 'client/workbench', workspace: 'core/workspace',
}
const directories = new Map(Object.entries(sourcePackages).map(([name, dir]) => [internal + name, `packages/${dir}`]))
const clients = new Set(['ui-kit', 'workbench', 'insights-view'])
const locales = new Set(['account', 'science', 'experiment', 'figure-studio', 'ideation', 'literature', 'math', 'scansci'])
const hashPattern = /^[0-9a-f]{64}$/
const commitPattern = /^[0-9a-f]{40}$/

function plainDirectory(path) {
  const full = resolve(path)
  for (let p = full; dirname(p) !== p; p = dirname(p)) {
    const stat = lstatSync(p)
    check(stat.isDirectory() && !stat.isSymbolicLink(), 'directory link or non-directory')
  }
  return full
}

function regular(path, limit = 128 * 1024 * 1024) {
  const stat = lstatSync(path)
  check(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= limit, `unsafe, empty or oversize input: ${basename(path)}`)
  return path
}

function pinned(file, expected, label) {
  const data = readFileSync(regular(file, 16 * 1024 * 1024))
  check(hashPattern.test(expected) && sha(data) === expected, `${label} pin mismatch`)
  return text(data)
}

const normalizeRepo = value => typeof value === 'string'
  ? value.replace(/^git\+/, '').replace(/\.git$/, '').replace(/\/+$/, '')
  : ''

/** Strictly validate the bounded candidate DSH range and its exact compile baseline. */
export function validateCompatRange(range, baseline) {
  check(typeof range === 'string' && range === range.trim() && range.length <= 120, 'invalid candidate DSH range')
  check(!/[~^*xX]/.test(range), 'candidate DSH range must use explicit bounded comparators')
  const clauses = range.split(/\s*\|\|\s*/)
  check(clauses.length >= 1 && clauses.every(clause => clause.length > 0), 'invalid candidate DSH range')
  const comparator = /^(>=|<=|>|<)(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/
  for (const clause of clauses) {
    const parts = clause.split(/\s+/)
    check(parts.length >= 2 && parts.every(part => comparator.test(part)),
      'candidate DSH range must list explicit lower and upper bounds')
    check(parts.some(part => part.startsWith('>')), 'candidate DSH range missing lower bound')
    check(parts.some(part => part.startsWith('<')), 'candidate DSH range missing upper bound')
  }
  check(typeof baseline === 'string' && semver.valid(baseline) === baseline && !baseline.includes('+'),
    'invalid compile DSH baseline')
  check(semver.validRange(range, { includePrerelease: true }) !== null, 'invalid candidate DSH range')
  check(semver.satisfies(baseline, range, { includePrerelease: true }), 'compile DSH baseline outside candidate range')
  return true
}

/** Verify that the source commit is the real clean git HEAD, not a hand-filled manifest value. */
export function assertSourceGit(dir, sourceCommit) {
  check(typeof dir === 'string' && dir.length > 0, 'missing --source-git-dir')
  check(commitPattern.test(sourceCommit) && !/^0+$/.test(sourceCommit), 'expected fixed 40-hex source commit')
  const full = plainDirectory(dir)
  const head = spawnSync('git', ['-C', full, 'rev-parse', 'HEAD'], { encoding: 'utf8' })
  check(head.status === 0 && head.stdout.trim() === sourceCommit,
    'source git HEAD does not match --source-commit')
  const status = spawnSync('git', ['-C', full, 'status', '--porcelain'], { encoding: 'utf8' })
  check(status.status === 0, 'source git status failed')
  check(status.stdout.trim() === '', 'source git tree is dirty')
  return true
}

/**
 * Validate DSH host declarations under strategy B: bounded declared range for engines/peers,
 * exact compile baseline for every host dev dependency (including peers), and no host package
 * in runtime dependencies. Keeps boundedness, baseline-coverage and safe-range validation.
 */
export function validateHostRanges(pkg, release, compileBaseline) {
  validateCompatRange(release.dsh, compileBaseline)
  check(pkg.engines?.dsh === release.dsh, `wrong candidate engines: ${pkg.name}`)
  const hostDsh = name => name.startsWith('@deepseek-ai/dsh')
  for (const name of Object.keys(pkg.dependencies ?? {})) {
    check(!host(name), `host package in runtime dependencies: ${pkg.name} -> ${name}`)
  }
  for (const section of ['dependencies', 'peerDependencies', 'devDependencies']) {
    for (const [name, range] of Object.entries(pkg[section] ?? {})) {
      if (!hostDsh(name)) continue
      check(typeof range === 'string' && range === range.trim() && !range.startsWith('workspace:'),
        `invalid host range: ${pkg.name} -> ${name}`)
      if (section === 'dependencies') check(false, `host package in runtime dependencies: ${pkg.name} -> ${name}`)
      if (section === 'peerDependencies') {
        // Peer declarations describe what the host may load: a bounded range covering the compile baseline,
        // identical to the candidate's declared engines range.
        validateCompatRange(range, compileBaseline)
        check(range === release.dsh, `wrong host peer range: ${pkg.name} -> ${name}`)
        check(pkg.devDependencies?.[name] === compileBaseline, `wrong host dev baseline: ${pkg.name} -> ${name}`)
      }
      if (section === 'devDependencies') {
        // Dev dependencies are the exact compile baseline, whether or not the package also declares a peer.
        check(range === compileBaseline, `wrong host dev baseline: ${pkg.name} -> ${name}`)
      }
    }
  }
  return true
}

/**
 * Load exact upstream license supplements without changing any input tarball.
 * Every supplement pins the target package integrity, a 40-hex upstream commit and the license bytes.
 */
export function loadLicenseSupplements(file, expectedSha256) {
  if (!file) {
    check(!expectedSha256, 'license supplement hash requires --license-supplements')
    return new Map()
  }
  check(typeof expectedSha256 === 'string' && hashPattern.test(expectedSha256), 'missing or invalid --license-supplements-sha256')
  const full = regular(resolve(file), 1024 * 1024)
  const data = JSON.parse(pinned(full, expectedSha256, 'license supplements'))
  check(data?.schemaVersion === 1 && Array.isArray(data.supplements), 'invalid license supplement manifest')
  const base = dirname(full)
  const supplements = new Map()
  for (const item of data.supplements) {
    validateName(item?.name)
    check(typeof item.version === 'string' && /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(item.version),
      'invalid license supplement version')
    const key = `${item.name}@${item.version}`
    check(!supplements.has(key), 'duplicate license supplement')
    check(/^sha512-[A-Za-z0-9+/]{86}==$/.test(item.integrity), 'invalid license supplement integrity')
    check(typeof item.license === 'string' && item.license.trim() !== '' && item.license !== 'UNLICENSED',
      'invalid license supplement license')
    check(typeof item.file === 'string' && /^(?:licen[cs]e|copying)(?:\.(?:md|txt|rst))?$/i.test(item.file),
      'invalid license supplement file name')
    check(typeof item.path === 'string' && item.path !== '' && !isAbsolute(item.path) && !item.path.includes('\\') &&
      !item.path.includes(':') && !item.path.split('/').includes('..'), 'unsafe license supplement path')
    const contentPath = resolve(base, item.path)
    check(inside(base, contentPath), 'license supplement path escapes directory')
    const content = readFileSync(regular(contentPath, 1024 * 1024))
    check(hashPattern.test(item.sha256) && sha(content) === item.sha256, `license supplement hash mismatch: ${key}`)
    check(content.length > 30, `license supplement too short: ${key}`)
    check(typeof item.retrievedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.retrievedAt),
      `invalid license supplement retrieval date: ${key}`)
    const source = item.source
    check(source && typeof source.repository === 'string' && /^https:\/\//.test(source.repository) &&
      normalizeRepo(source.repository) === source.repository,
      `invalid license supplement repository: ${key}`)
    check(typeof source.commit === 'string' && commitPattern.test(source.commit) && !/^0+$/.test(source.commit),
      `license supplement must pin a 40-hex commit: ${key}`)
    check(typeof source.url === 'string' && /^https:\/\//.test(source.url), `invalid license supplement URL: ${key}`)
    check(typeof source.method === 'string' && source.method.trim().length >= 10,
      `missing license supplement verification method: ${key}`)
    supplements.set(key, { ...item, content, contentPath })
  }
  return supplements
}

/** Accept any canonical stable or prerelease SemVer (for example 0.2.0 or 0.2.0-next.20261226.1). */
export function validateReleaseVersion(version) {
  check(typeof version === 'string' && version === version.trim() && semver.valid(version) === version,
    'invalid release version')
  return true
}

function inputs(options) {
  const { sourceCommit, manifestSha256, lockSha256 } = options
  check(commitPattern.test(sourceCommit) && !/^0+$/.test(sourceCommit), 'expected fixed 40-hex source commit')
  validateCompatRange(options.dshRange, options.compileBaseline)
  assertSourceGit(options.sourceGitDir, sourceCommit)
  const root = plainDirectory(options.releaseDir)
  const release = JSON.parse(pinned(join(root, 'release-manifest.json'), manifestSha256, 'manifest'))
  check(release.name === 'werden-science' && release.repository === repository && release.schemaVersion === 1 &&
    release.commit === sourceCommit, 'wrong release identity')
  validateReleaseVersion(release.version)
  check(release.dsh === options.dshRange && release.node === '^24.22.3 || >=26.13.1', 'wrong candidate engines')
  check(Array.isArray(release.packages) && release.packages.length === directories.size, `expected ${directories.size} packages`)
  const escapedVersion = release.version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const checksumPattern = new RegExp(`^([0-9a-f]{64})  (werden-science-dsh-[a-z0-9-]+-${escapedVersion}\\.tgz)$`)
  const checksums = new Map()
  for (const line of text(readFileSync(regular(join(root, 'SHA256SUMS'), 65536))).trimEnd().split('\n')) {
    const match = checksumPattern.exec(line)
    check(match && !checksums.has(match[2]), 'invalid or duplicate SHA256SUMS entry')
    checksums.set(match[2], match[1])
  }
  const records = new Map()
  for (const record of release.packages) {
    check(directories.has(record.name) && !records.has(record.name) && directories.get(record.name) === record.directory &&
      record.version === release.version && record.tarball === `${record.name.slice(1).replace('/', '-')}-${record.version}.tgz` &&
      Number.isSafeInteger(record.size) && record.size > 0 && hashPattern.test(record.sha256) &&
      checksums.get(record.tarball) === record.sha256, 'unexpected package identity')
    regular(join(root, record.tarball))
    records.set(record.name, record)
  }
  check(checksums.size === records.size && readdirSync(root).every(name =>
    ['release-manifest.json', 'SHA256SUMS'].includes(name) || checksums.has(name)), 'unexpected release files or checksums')
  const deps = records.get(entry).dependencies
  check([...directories.keys()].every(name => name === entry || deps[name] === release.version) &&
    Object.keys(deps).filter(name => name.startsWith('@werden-science/')).length === directories.size - 1, `entry must depend on all ${directories.size - 1} internal packages`)
  const lockFile = resolve(options.lockFile)
  plainDirectory(dirname(lockFile))
  const rows = [...records.values()].sort((a, b) => a.name < b.name ? -1 : 1)
  const plan = planRuntime(pinned(lockFile, lockSha256, 'lockfile'), rows)
  return { root, release, records, rows, plan }
}

// The loader embeds JS scalars in nested groups. Treat them as inert strings, not code.
const schema = yaml.JSON_SCHEMA.extend(new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar' }))

export function checkPatch(source) {
  const patch = yaml.load(source, { schema })
  const names = new Set()
  const seen = new Set()
  check(Array.isArray(patch) && patch.length && patch.every(op => Array.isArray(op?.insert)), 'invalid patch operations')
  function scan(rows, depth) {
    check(Array.isArray(rows) && depth < 20 && !seen.has(rows), 'invalid or recursive plugin group')
    seen.add(rows)
    const ids = new Set()
    for (const { id, name, config, group } of rows) {
      check(typeof id === 'string' && id && !ids.has(id), 'duplicate or missing plugin id in row scope')
      ids.add(id)
      check(typeof name === 'string' && (directories.has(name) || /^@werden-science\/dsh-[a-z0-9-]+$/.test(name) ||
        /^@deepseek-ai\/dsh-[a-z0-9-]+$/.test(name) || name === 'cordis:group'), 'invalid patch plugin name')
      if (directories.has(name)) names.add(name)
      if (group || name === 'cordis:group') scan(config, depth + 1)
      else if (config?.plugins !== undefined) scan(config.plugins, depth + 1)
    }
  }
  scan(patch.flatMap(op => op.insert), 0)
  // dsh-contracts is a library, not a plugin row. Repeated skill IDs in distinct presets are normal.
  for (const name of directories.keys()) if (name !== internal + 'contracts') check(names.has(name), `missing patch plugin: ${name}`)
}

/** Standalone calc is a second installable bundle; its patch inserts only the shared werden-calc row. */
export function checkCalcPatch(source) {
  const patch = yaml.load(source, { schema })
  check(Array.isArray(patch) && patch.length === 1 && Array.isArray(patch[0]?.insert), 'invalid calc patch operations')
  const rows = patch[0].insert
  check(rows.length === 1, 'calc bundle patch must insert exactly one row')
  check(rows[0]?.id === 'werden-calc' && rows[0]?.name === '@werden-science/dsh-calc',
    'calc bundle patch must insert werden-calc')
}

/**
 * The flattened science distribution still has one profile entry bundle.
 * Calc may also declare dsh.bundle so it can be installed on its own; other
 * vendored packages must not.
 */
export function checkInternalBundle(pkg, patchText) {
  if (pkg.name === entry) {
    check(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'invalid bundle patch path')
    check(typeof patchText === 'string' && patchText.length, `${pkg.name} missing cordis.patch.yml`)
    checkPatch(patchText)
    return
  }
  if (pkg.name === `${internal}calc`) {
    check(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'invalid calc bundle patch path')
    check(typeof patchText === 'string' && patchText.length, `${pkg.name} missing cordis.patch.yml`)
    checkCalcPatch(patchText)
    return
  }
  check(pkg.dsh?.bundle === undefined, 'unexpected second bundle')
}

export function validateAssetPaths(pkg, files) {
  function present(path) {
    check(typeof path === 'string' && !path.includes('\\') && !path.includes(':') && !path.startsWith('/') &&
      !path.split('/').includes('..'), `unsafe asset path: ${pkg.name}`)
    // Legacy directory exports such as { "./": "./" } or "./*": "./*" map to the package root.
    if (path === '.' || path === './') return true
    const file = path.replace(/^\.\//, '').replace(/\/$/, '')
    if (path.endsWith('/')) return [...files].some(f => f.startsWith(file + '/'))
    if (file.includes('*')) {
      // Package exports such as jose's `./jws/*` -> `./dist/types/jws/*.d.ts` map `*` to a value that may
      // itself contain slashes (e.g. dist/types/jws/flattened/module.d.ts has no direct *.d.ts sibling).
      // posix.matchesGlob treats `*` as a single path segment; allow `*` to cross directories instead.
      const pattern = new RegExp('^' + file.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$')
      return [...files].some(f => pattern.test(f))
    }
    return files.has(file)
  }
  // Custom export conditions (for example "standard-schema-spec") may name source files that
  // are intentionally not packed; only conditions used for resolution must be present.
  const conditions = new Set(['types', 'typings', 'import', 'require', 'node', 'node-addons', 'browser', 'default', 'development', 'production', 'worker'])
  function visit(value, key) {
    if (value === null || value === undefined) return
    if (typeof value === 'string') check(present(value), `missing export: ${pkg.name} ${value}`)
    else {
      check(typeof value === 'object', 'invalid export')
      for (const [name, child] of Object.entries(value)) {
        if (key === 'conditions' && !conditions.has(name)) continue
        visit(child, key === 'conditions' || name === 'conditions' ? 'conditions' : key)
      }
    }
  }
  if (pkg.exports && typeof pkg.exports === 'object' && !Array.isArray(pkg.exports) &&
    Object.keys(pkg.exports).some(name => name.startsWith('.') || name.startsWith('#'))) {
    for (const value of Object.values(pkg.exports)) visit(value, 'conditions')
  } else visit(pkg.exports, 'conditions')
  if (pkg.main) check(present(pkg.main) || ['.js', '.cjs', '.json', '/index.js'].some(ext => present(pkg.main + ext)), `missing main: ${pkg.name}`)
  if (pkg.types) check(present(pkg.types), `missing types: ${pkg.name}`)
}

export function checkUiKitNotices(files, get) {
  for (const file of ['THIRD-PARTY-NOTICES.txt', 'UI-DERIVATIONS.md']) {
    check(files.has(file) && get(file).length, `${internal}ui-kit missing ${file}`)
  }
  const notices = text(get('THIRD-PARTY-NOTICES.txt'))
  const derivations = text(get('UI-DERIVATIONS.md'))
  // Rights records may either list open items ("Unresolved") or record their resolution
  // (rights-holder confirmation / clean-room replacements); both must keep attribution context.
  check(notices.includes('Werden Science ui-kit') &&
    /(?:rights|Unresolved)/i.test(derivations) &&
    /(?:attribution|notice|clean-room)/i.test(derivations),
    'missing ui-kit embedded license notices or rights record')
}

function validateInternal(node, pkg, release, record, files, get, compileBaseline) {
  const suffix = pkg.name.slice(internal.length)
  const need = (...items) => items.forEach(file => check(files.has(file) && get(file).length, `${pkg.name} missing ${file}`))
  validateHostRanges(pkg, release, compileBaseline)
  check(pkg.license === 'MIT' && pkg.private !== true && pkg.repository?.url === repository &&
    pkg.repository.directory === record.directory, `wrong package repository or license: ${pkg.name}`)
  check(pkg.engines?.dsh === release.dsh && pkg.type === 'module' && pkg.main === 'lib/index.js' &&
    pkg.types === 'lib/types/index.d.ts' && pkg.exports?.['.']?.default === './lib/index.js' &&
    pkg.exports?.['.']?.types === './lib/types/index.d.ts', `package contract mismatch: ${pkg.name}`)
  check(JSON.stringify(pkg.dependencies ?? {}) === JSON.stringify(record.dependencies) &&
    !Object.keys(pkg.optionalDependencies ?? {}).length, `packed dependencies differ: ${pkg.name}`)
  for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
    for (const [name, range] of Object.entries(pkg[section] ?? {})) {
      check(typeof range === 'string' && !range.startsWith('workspace:'), `workspace protocol: ${pkg.name}`)
      if (name.startsWith('@werden-science/')) check(directories.has(name) && range === release.version, 'incorrect internal version')
    }
  }
  check(pkg.peerDependencies?.['@deepseek-ai/cordis'] && Object.entries(pkg.peerDependencies).every(([name, spec]) => {
    if (name.startsWith('@deepseek-ai/dsh')) {
      return spec === release.dsh && pkg.devDependencies?.[name] === compileBaseline
    }
    return !host(name) || pkg.devDependencies?.[name] === spec
  }), 'host peer/dev mismatch')
  check(Array.isArray(pkg.files) && pkg.files.includes('lib/index.js'), `missing files list: ${pkg.name}`)
  for (const p of pkg.files) {
    check(typeof p === 'string' && !p.startsWith('!') && !p.startsWith('/') && !p.includes('\\') && !p.includes(':') &&
      !p.split('/').includes('..'), 'unsafe files rule')
    if (!p.includes('*')) check(files.has(p) || [...files].some(f => f.startsWith(p + '/')), `missing files entry: ${p}`)
  }
  need('LICENSE', 'lib/index.js', 'lib/types/index.d.ts')
  check(sha(text(get('LICENSE')).trim()) === licenseHash, `missing project MIT text: ${pkg.name}`)
  if (clients.has(suffix)) {
    need('lib/client.js')
    check(pkg.dsh?.client?.platform === 'web' && pkg.exports['./client']?.default === './lib/client.js' &&
      text(get('lib/client.js')).includes('__ModuleLoader__.load'), `invalid client artifact: ${pkg.name}`)
  } else check(!pkg.dsh?.client, 'unexpected client declaration')
  if (locales.has(suffix)) for (const lang of ['en', 'zh']) {
    const file = `locale/${lang}.json`
    need(file)
    const locale = JSON.parse(text(get(file)))
    check(locale && Object.keys(locale).length, `empty locale: ${pkg.name}`)
    if (locale.meta?.detail) need(locale.meta.detail.replace(/^\.\//, ''))
  }
  if (pkg.name === entry || pkg.name === `${internal}calc`) need('cordis.patch.yml')
  checkInternalBundle(pkg, files.has('cordis.patch.yml') ? text(get('cordis.patch.yml')) : undefined)
  if (['resume-session', 'calc'].includes(suffix)) need('NOTICE.md')
  if (suffix === 'bridge') {
    const ids = Array.from({ length: 17 }, (_, i) => String(i + 1).padStart(2, '0'))
      .flatMap(id => id === '10' ? ['10a', '10b', '10c', '10d'] : id)
    for (const id of ids) need(`assets/onboarding/G${id}.gif`, `assets/onboarding/G${id}-poster.png`)
    need('assets/research-agent-avatars/png/128/coordinator.png')
  }
  if (suffix === 'literature') need('python/material_media_worker.py', 'python/pdf_figure_detector.py')
  if (suffix === 'scansci') {
    need('LICENSE', 'python/worker.py', 'python/vendor/LICENSE', 'python/upstream.lock.json',
      'upstream-contract.json', 'python/vendor/bibtex.py', 'python/vendor/citation.py')
    const lock = JSON.parse(text(get('python/upstream.lock.json')))
    check(commitPattern.test(lock.revision) && lock.revision === JSON.parse(text(get('upstream-contract.json'))).revision &&
      sha(text(get('python/vendor/LICENSE'))) === lock.sha256?.LICENSE, 'ScanSci revision or license mismatch')
  }
  if (suffix === 'skills') {
    need('ATTRIBUTION.md', 'NOTICE-OpenScience', 'LICENSE-OpenScience', 'scripts/reviewed-files.json')
    const review = JSON.parse(text(get('scripts/reviewed-files.json')))
    check(review.schema === 1 && commitPattern.test(review.commit) && Array.isArray(review.files) && review.files.length,
      'invalid skills lock')
    const actual = new Set([...files].filter(p => p.startsWith('skills/')))
    for (const row of review.files) check(actual.delete(row.path) && sha(text(get(row.path))) === row.sha256,
      'unreviewed or missing skill asset')
    check(!actual.size && review.files.some(r => r.path.endsWith('/SKILL.md')), 'skill coverage mismatch')
  }
  if (suffix === 'ui-kit') checkUiKitNotices(files, get)
  if (suffix === 'figure-studio') {
    const base = 'python/werden_plot/', preview = base + 'previews/'
    need(base + 'pyproject.toml', base + 'src/werden_plot/__init__.py', preview + 'manifest.json',
      preview + 'journals.json', preview + 'palettes.json')
    const list = JSON.parse(text(get(preview + 'manifest.json')))
    check(Array.isArray(list) && list.length && new Set(list.map(row => row.file)).size === list.length, 'invalid previews list')
    for (const row of list) {
      check(/^[a-zA-Z0-9._-]+\.png$/.test(row.file), 'unsafe preview name')
      need(preview + row.file)
      check(get(preview + row.file).length === row.sizeBytes, 'preview size mismatch')
    }
  }
}

function inventory(dir) {
  const files = new Set()
  for (const file of readdirSync(dir, { recursive: true })) {
    const stat = lstatSync(join(dir, file))
    check(stat.isDirectory() || (stat.isFile() && stat.nlink === 1), 'unsafe staged file')
    if (stat.isFile()) files.add(file.replaceAll('\\', '/'))
  }
  return files
}

export function validatePackage(plan, node, dir, release, record, supplements, usedSupplements, compileBaseline) {
  const files = inventory(dir)
  function get(file) {
    check(files.has(file), `missing resource in ${node.name}`)
    return readFileSync(join(dir, file))
  }
  const pkg = JSON.parse(text(get('package.json')))
  check(!files.has('binding.gyp') && !files.has('github-bundle-source.json'), 'native build or reserved receipt')
  checkRuntime(plan, node, pkg)
  validateAssetPaths(pkg, files)
  if (node.internal) validateInternal(node, pkg, release, record, files, get, compileBaseline)
  else {
    const license = [...files].find(file => /^(?:licen[cs]e|copying)(?:\.(?:md|txt|rst))?$/i.test(file))
    check(typeof pkg.license === 'string' && pkg.license.trim() && pkg.license !== 'UNLICENSED', `missing third-party license: ${node.name}`)
    const key = `${node.name}@${node.version}`
    const supplement = supplements.get(key)
    if (license) {
      check(!supplement, `unexpected license supplement: ${key}`)
      check(get(license).length > 30, `missing third-party license: ${node.name}`)
    } else {
      check(supplement, `missing third-party license: ${node.name}`)
      check(supplement.license === pkg.license, `license supplement license mismatch: ${key}`)
      const artifact = plan.artifacts.get(key)
      check(artifact && artifact.integrity === supplement.integrity, `license supplement integrity mismatch: ${key}`)
      check(normalizeRepo(pkg.repository?.url ?? pkg.repository) === normalizeRepo(supplement.source.repository),
        `license supplement repository mismatch: ${key}`)
      check(![...files].some(file => file.toLowerCase() === supplement.file.toLowerCase()),
        `license supplement collides with package file: ${key}`)
      writeFileSync(join(dir, supplement.file), supplement.content, { flag: 'wx' })
      files.add(supplement.file)
      usedSupplements.add(key)
    }
    check(pkg.exports || pkg.main || files.has('index.js') || pkg.types || files.has('index.d.ts'), `no runtime or type entry: ${node.name}`)
  }
  return { dir, files, pkg }
}

export function requiredArchives(options) {
  const { plan } = inputs(options)
  return { target, archives: [...plan.artifacts.values()], skipped: plan.skipped }
}

export function buildGitBundle(options) {
  const output = resolve(options.outDir), parent = plainDirectory(dirname(output))
  check(!lstatSync(output, { throwIfNoEntry: false }), 'refusing to overwrite existing output')
  const { root, release, records, rows, plan } = inputs(options)
  const supplements = loadLicenseSupplements(options.licenseSupplementsFile, options.licenseSupplementsSha256)
  for (const [key, supplement] of supplements) {
    const artifact = plan.artifacts.get(key)
    check(artifact && artifact.integrity === supplement.integrity, `license supplement target mismatch: ${key}`)
  }
  const vendor = plainDirectory(options.vendorDir)
  check(!inside(root, parent) && !inside(vendor, parent), 'output must be separate from inputs')
  const parts = [
    ...rows.map(record => ({ key: record.name, file: join(root, record.tarball), size: record.size, sha256: record.sha256 })),
    ...[...plan.artifacts].map(([key, record]) => ({ key, file: regular(join(vendor, record.file)), integrity: record.integrity })),
  ]
  const { placements, dependencies } = layout(plan)
  const temp = realpathSync(tmpdir())
  const stage = mkdtempSync(join(temp, 'ws-dist-'))
  try {
    writeFileSync(join(stage, 'plan.json'), JSON.stringify(parts), { flag: 'wx' })
    const result = spawnSync(options.python ?? 'python', ['-I', '-B', join(import.meta.dirname, 'github-bundle-unpack.py'), stage], { stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) {
      const errorFile = join(stage, 'failure.txt')
      const detail = lstatSync(errorFile, { throwIfNoEntry: false }) ? readFileSync(errorFile, 'utf8') : 'require Python 3.12+'
      const index = Number.parseInt(detail.match(/^\d+/)?.[0] ?? '', 10)
      check(false, `archive ${parts[Number.isNaN(index) ? 0 : index]?.key ?? ''}: ${detail}`)
    }
    const sources = new Map()
    const usedSupplements = new Set()
    const byArtifact = new Map([...plan.nodes.values()].map(node => [node.artifact ?? node.key, node]))
    for (const [i, part] of parts.entries()) {
      const node = byArtifact.get(part.key)
      sources.set(node.key, validatePackage(plan, node, join(stage, String(i)), release, records.get(node.name), supplements, usedSupplements, options.compileBaseline))
    }
    check(usedSupplements.size === supplements.size, 'unused license supplement')
    const placementByKey = new Map([...placements].map(([path, node]) => [node.artifact ?? node.key, path]))
    const licenseSupplements = [...supplements.entries()].map(([key, supplement]) => ({
      name: supplement.name,
      version: supplement.version,
      license: supplement.license,
      integrity: supplement.integrity,
      file: posix.join(placementByKey.get(key), supplement.file),
      sha256: supplement.sha256,
      source: supplement.source,
      retrievedAt: supplement.retrievedAt,
    }))
    const receipt = {
      source: {
        repository, commit: release.commit, manifestSha256: options.manifestSha256, lockSha256: options.lockSha256,
        licenseSupplementsSha256: options.licenseSupplementsSha256 ?? null,
      },
      version: release.version, target, dsh: release.dsh, entry,
      compat: { dshRange: release.dsh, compileBaseline: options.compileBaseline },
      tool: toolIdentity,
      internalPackages: rows.map(record => record.name).filter(name => name !== entry),
      thirdParty: [...plan.artifacts.values()],
      excludedByPlatform: plan.skipped,
      licenseSupplements,
      layout: Object.fromEntries([...placements].map(([path, node]) => [path || '.', `${node.name}@${node.version}`])),
    }
    const manifest = {
      ...sources.get(entry).pkg,
      dependencies,
      bundleDependencies: Object.keys(dependencies),
      files: [...new Set([...sources.get(entry).pkg.files, 'node_modules', 'github-bundle-source.json'])],
      os: [target.os], cpu: [target.cpu],
      ...(target.libc && { libc: [target.libc] }),
    }
    delete manifest.devDependencies
    // Leave host peers visible to DSH but never let a consumer's auto-install policy pull a second host.
    manifest.peerDependenciesMeta = { ...manifest.peerDependenciesMeta }
    for (const name of Object.keys(manifest.peerDependencies).filter(host)) manifest.peerDependenciesMeta[name] = { optional: true }
    check(!manifest.packageManager && !manifest.pnpm, 'unexpected installer configuration')
    // Create the output only after all validation succeeded; never rm a caller-supplied path.
    mkdirSync(output)
    for (const [path, node] of placements) {
      const { dir, files } = sources.get(node.key)
      for (const name of files) {
        if (!path && name === 'package.json') continue
        const dest = join(output, path, name)
        mkdirSync(dirname(dest), { recursive: true })
        copyFileSync(join(dir, name), dest, constants.COPYFILE_EXCL)
      }
    }
    writeFileSync(join(output, 'github-bundle-source.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' })
    writeFileSync(join(output, 'package.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
    return receipt
  } finally {
    check(dirname(stage) === temp && /^ws-dist-[\w-]{6}$/.test(basename(stage)), 'unsafe staging cleanup')
    rmSync(stage, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try {
    const names = [
      'release-dir', 'source-commit', 'manifest-sha256', 'lock-file', 'lock-sha256', 'dsh-range', 'compile-baseline',
      'source-git-dir', 'vendor-dir', 'out', 'python', 'license-supplements', 'license-supplements-sha256',
    ]
    const { values } = parseArgs({
      options: { ...Object.fromEntries(names.map(key => [key, { type: 'string' }])), plan: { type: 'boolean' } },
    })
    const required = ['release-dir', 'source-commit', 'manifest-sha256', 'lock-file', 'lock-sha256', 'dsh-range',
      'compile-baseline', 'source-git-dir', ...(values.plan ? [] : ['vendor-dir', 'out'])]
    for (const key of required) check(values[key], `missing --${key}`)
    check(Boolean(values['license-supplements']) === Boolean(values['license-supplements-sha256']),
      '--license-supplements and --license-supplements-sha256 must be provided together')
    const options = {
      releaseDir: values['release-dir'], sourceCommit: values['source-commit'], manifestSha256: values['manifest-sha256'],
      lockFile: values['lock-file'], lockSha256: values['lock-sha256'], dshRange: values['dsh-range'],
      compileBaseline: values['compile-baseline'], sourceGitDir: values['source-git-dir'],
      vendorDir: values['vendor-dir'], outDir: values.out, python: values.python,
      licenseSupplementsFile: values['license-supplements'], licenseSupplementsSha256: values['license-supplements-sha256'],
    }
    const result = values.plan ? requiredArchives(options) : buildGitBundle(options)
    console.log(JSON.stringify({ tool: toolIdentity, compat: { dshRange: options.dshRange, compileBaseline: options.compileBaseline }, ...result }, null, 2))
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid input syntax' : error.message)
    process.exitCode = 1
  }
}
