/** Audit the shipped ui-kit client, not every package present in the pnpm store. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { load } from 'js-yaml'
import { resolveExternals } from './build-client-bundles.mjs'
import { FORBIDDEN_SHIPPED_MARKERS, cleanRoomClientPlugins } from './ui-clean-room.mjs'
import { tarCommand } from './release-preflight.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const UI = 'packages/client/ui-kit'
const DIR = join(ROOT, UI)
const NOTICES = 'THIRD-PARTY-NOTICES.txt'
const DERIVATIONS = 'UI-DERIVATIONS.md'
const ASSET_LICENSES = 'ASSET-LICENSES.md'
const text = file => readFileSync(file, 'utf8')
const lf = s => s.replaceAll('\r\n', '\n')
const sha = s => createHash('sha256').update(s).digest('hex')
const requireThat = (ok, message) => { if (!ok) throw new Error(`ui notices: ${message}`) }
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0

// esbuild may have composed another source map (e.g. pdf.js and Lucide's shared/src).
// Replay in memory to get *emitted* inputs and reject a stale bundle or map before attribution.
async function emittedInputs(pkg, js, map) {
  const result = await build({
    absWorkingDir: DIR, entryPoints: [existsSync(join(DIR, 'src/client/index.tsx')) ? 'src/client/index.tsx' : 'src/client/index.ts'],
    bundle: true, format: 'cjs', platform: 'browser', target: 'es2022', sourcemap: 'external',
    outdir: 'lib', entryNames: 'client', external: resolveExternals(pkg),
    plugins: cleanRoomClientPlugins(ROOT),
    define: { 'process.env.NODE_ENV': '"production"' }, charset: 'utf8', write: false, logLevel: 'silent', metafile: true,
  })
  const output = suffix => result.outputFiles.find(f => f.path.endsWith(suffix))?.text
  const body = output('client.js')?.trimEnd()
  requireThat(body && js.includes(`    const exports = module.exports;\n${body}\n    module.exports.werdenStylesheet = `), 'client.js differs from esbuild replay; rebuild first')
  requireThat(output('client.js.map') === map, 'stale client.js.map; rebuild first')
  return Object.entries(result.metafile.outputs['lib/client.js'].inputs)
    .filter(([, input]) => input.bytesInOutput > 0).map(([file]) => file)
}

// Resolve the actual emitting package directory. Never infer a version from a truncated pnpm peer suffix.
const STORE_INPUT = /^(?:\.\.\/){3}node_modules\/\.pnpm\/([^/]+)\/node_modules\/((?:@[^/]+\/)?[^/]+)\/(.+)$/
export function mapOwners(inputs, sources) {
  const owners = new Map()
  for (const file of inputs) {
    if (/^(?:src\/client\/|\.\.\/\.\.\/core\/contracts\/lib\/)/.test(file) && !file.includes('node_modules/')) continue
    const match = file.match(STORE_INPUT)
    requireThat(match && !file.slice(9).split('/').some(x => !x || x === '..' || x === '.') && !/[\\:]/.test(file), `unclassified input ${file}`)
    const [, slot, name, subpath] = match
    const row = owners.get(slot) ?? { slot, name, inputs: [], mapped: 0 }
    requireThat(row.name === name, `ambiguous owner ${slot}`)
    row.inputs.push(subpath)
    owners.set(slot, row)
  }
  const pdf = [...owners.values()].filter(row => row.name === 'pdfjs-dist' && row.inputs.includes('build/pdf.mjs'))
  for (const source of sources) {
    if (/^(?:\.\.\/src\/client\/|\.\.\/\.\.\/\.\.\/core\/contracts\/src\/)/.test(source) && !source.includes('node_modules/')) continue
    if (source.startsWith('webpack://pdf.js/')) {
      requireThat(pdf.length === 1, 'PDF.js source without one emitted pdfjs-dist/build/pdf.mjs')
      pdf[0].mapped++
      continue
    }
    const match = source.startsWith('../') && source.slice(3).match(STORE_INPUT)
    const owner = match && owners.get(match[1])
    requireThat(owner && (owner.name === match[2] || (owner.name === 'lucide-react' && match[2] === 'shared' && match[3] === 'src/utils.ts')), `unmatched map source ${source}`)
    owner.mapped++
  }
  requireThat(owners.size > 0 && [...owners.values()].every(row => row.mapped > 0), 'empty inventory or emitted package absent from map')
  return [...owners.values()]
}

const reviewed = new Set(['MIT', 'ISC', 'Apache-2.0', '0BSD', 'BSD-3-Clause', '(MPL-2.0 OR Apache-2.0)'])
const licenseName = /^(?:licen[sc]e|copying)(?:$|[._-])/i
const legalName = /^(?:licen[sc]e|copying|notice|copyright(?:notice)?|third[._-]?party(?:[._-]?notices)?)(?:$|[._-])/i
export function collectPackage(folder, name, lock, importer = UI) {
  const pkg = JSON.parse(text(join(folder, 'package.json')))
  const id = `${pkg.name}@${pkg.version}`
  const integrity = lock.packages?.[id]?.resolution?.integrity
  requireThat(pkg.name === name && /^sha512-[\w+/]+=*$/.test(integrity ?? '') && Object.keys(lock.snapshots ?? {}).some(k => k === id || k.startsWith(`${id}(`)), `not in frozen lock: ${id}`)
  const pinned = lock.importers?.[importer]?.dependencies?.[name] ?? lock.importers?.[importer]?.devDependencies?.[name]
  if (pinned) requireThat(pinned.version.split('(')[0] === pkg.version, `importer mismatch: ${id}`)
  requireThat(reviewed.has(pkg.license), `unreviewed license for ${id}: ${pkg.license ?? 'unknown'}`)
  const files = readdirSync(folder).filter(f => legalName.test(f)).sort()
  requireThat(files.some(f => licenseName.test(f)), `missing license text for ${id}`)
  const documents = files.map(file => {
    const path = join(folder, file)
    requireThat(lstatSync(path).isFile(), `not a regular legal file: ${id}/${file}`)
    const body = lf(text(path))
    requireThat(body.trim() && !body.includes('\uFFFD') && !body.includes('\0'), `invalid legal text: ${id}/${file}`)
    return { file, body }
  })
  if (name === 'pdfjs-dist') {
    const notice = text(join(folder, 'build/pdf.mjs')).match(/^\/\*\*\s*\* @licstart[\s\S]+?@licend[\s\S]+?\*\//)?.[0]
    requireThat(notice, 'missing PDF.js embedded copyright notice')
    documents.push({ file: 'build/pdf.mjs (header)', body: lf(notice) })
  }
  return { id, license: pkg.license, integrity, documents }
}

export function renderNotices(rows) {
  const texts = new Map()
  const lines = [
    'Werden Science ui-kit — third-party software notices',
    'Only the JavaScript and CSS inputs of the shipped client are inventoried here.',
    'The client is bundled, transpiled and tree-shaken. Styles are compiled and scoped;',
    'KaTeX font-face declarations are removed. Original source notices remain in the source map.',
    'See UI-DERIVATIONS.md for additional attributions, exclusions and clean-room replacements,',
    'and ASSET-LICENSES.md for rights-holder authorization and project MIT terms.',
    'Each package lists its pnpm lockfile integrity and references the complete texts below.',
    'SHA-256 of each text is computed with LF line endings. Identical texts are printed once.', '',
  ]
  const ids = new Set()
  for (const row of [...rows].sort((a, b) => cmp(a.id, b.id))) {
    requireThat(!ids.has(row.id), `duplicate package ${row.id}`)
    ids.add(row.id)
    lines.push(`${row.id} | ${row.license} | ${row.kind}`, `  ${row.integrity}`)
    for (const { file, body } of row.documents) {
      const key = sha(body)
      texts.set(key, body)
      lines.push(`  ${file} => ${key}`)
    }
  }
  for (const [key, body] of [...texts].sort(([a], [b]) => cmp(a, b))) lines.push('', `========== ${key} ==========`, body)
  return `${lines.join('\n').trimEnd()}\n`
}

export function checkNotices(expected, delivered) {
  requireThat(lf(delivered) === expected, 'stale or missing license/NOTICE content; review changes before updating')
}

async function inventory() {
  const pkg = JSON.parse(text(join(DIR, 'package.json')))
  const js = text(join(DIR, 'lib/client.js'))
  const map = text(join(DIR, 'lib/client.js.map'))
  const css = text(join(DIR, 'lib/werden.css'))
  const lock = load(text(join(ROOT, 'pnpm-lock.yaml')))
  const inputs = await emittedInputs(pkg, js, map)
  const owners = mapOwners(inputs, JSON.parse(map).sources)
  const rows = owners.map(({ slot, name }) => {
    const folder = join(ROOT, 'node_modules', '.pnpm', slot, 'node_modules', name)
    requireThat(realpathSync(folder).startsWith(realpathSync(join(ROOT, 'node_modules')) + sep), `foreign dependency ${name}`)
    return { ...collectPackage(folder, name, lock), kind: name === 'katex' ? 'JS + CSS' : 'JS' }
  })
  // CSS is appended outside esbuild's map by scope-client-css.mjs and build-client-bundles.mjs.
  requireThat(js.includes(`module.exports.werdenStylesheet = ${JSON.stringify(css)};`) && css.includes('.katex') && css.includes('--tw-enter-') && rows.some(row => row.kind === 'JS + CSS'), 'unverified CSS inputs')
  for (const name of ['tailwindcss', 'tw-animate-css']) {
    const row = collectPackage(join(ROOT, 'node_modules', name), name, lock, '.')
    if (name === 'tailwindcss') requireThat(css.includes(`tailwindcss v${row.id.split('@')[1]} `), 'Tailwind version mismatch')
    rows.push({ ...row, kind: 'CSS' })
  }
  return { pkg, rows, js, map, notices: renderNotices(rows) }
}

/** Inspect fixed archive members without unpacking an untrusted tarball into the worktree. */
export function checkArchive(readMember, expected) {
  const packed = JSON.parse(readMember('package.json'))
  requireThat(packed.name === expected.pkg.name && packed.version === expected.pkg.version && !packed.scripts?.prepack, 'wrong packed package or leaked prepack hook')
  for (const [file, body] of [['lib/client.js', expected.js], ['lib/client.js.map', expected.map], [DERIVATIONS, expected.derivations], [ASSET_LICENSES, expected.assetLicenses]]) {
    requireThat(readMember(file) === body, `packed ${file} differs from audited input`)
  }
  checkNotices(expected.notices, readMember(NOTICES))
}

async function main(args) {
  const [mode, file] = args
  requireThat((args.length === 1 && ['--check', '--write'].includes(mode)) || (args.length === 2 && mode === '--tarball'), 'use --check, --write or --tarball <file.tgz>')
  const inv = await inventory()
  const derivations = text(join(DIR, DERIVATIONS))
  const assetLicenses = text(join(DIR, ASSET_LICENSES))
  requireThat(derivations.trim() && inv.pkg.files.includes(DERIVATIONS) && inv.pkg.files.includes(NOTICES), 'missing attribution or files entry')
  requireThat(assetLicenses.trim() && inv.pkg.files.includes(ASSET_LICENSES), 'missing asset license or files entry')
  requireThat(!inv.js.includes('data:image/png;base64') && !inv.map.includes('data:image/png;base64'), 'unauthorized embedded base64 PNG remains in the client bundle; review scripts/ui-rights-policy.mjs')
  for (const marker of FORBIDDEN_SHIPPED_MARKERS) {
    requireThat(!inv.js.includes(marker) && !inv.map.includes(marker), `unresolved third-party marker remains in shipped client: ${marker}`)
  }
  if (mode === '--write') writeFileSync(join(DIR, NOTICES), inv.notices, 'utf8')
  checkNotices(inv.notices, text(join(DIR, NOTICES)))
  if (mode === '--tarball') {
    const read = member => execFileSync(tarCommand(), ['-xOf', resolve(file), `package/${member}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    checkArchive(read, { ...inv, derivations, assetLicenses })
  }
  console.error(`ui-kit ${mode}: ${inv.rows.length} embedded packages; ${inv.rows.reduce((n, row) => n + row.documents.length, 0)} documents; notices sha256=${sha(inv.notices)}. Not a rights clearance.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1 })
}
