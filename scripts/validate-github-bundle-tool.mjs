#!/usr/bin/env node
// Positive/negative validation for the compat delivery tool copy.
// Usage: node validate-tool.mjs [--out=<json>] [--source-git-dir=<dir>] [--source-commit=<40hex>]
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { assertSourceGit, validateAssetPaths, validateCompatRange, validateHostRanges, validateReleaseVersion } from './github-bundle-delivery.mjs'
import { planRuntime } from './github-bundle-runtime.mjs'

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const i = a.indexOf('=')
  return i === -1 ? [a.replace(/^--/, ''), true] : [a.slice(2, i), a.slice(i + 1)]
}))
const RANGE = '>=0.3.0-rc.1 <0.4.0-0'
const BASELINE = '0.3.0-rc.4'
const release = { dsh: RANGE }
const results = []
function pass(name, fn) {
  try { fn(); results.push({ name, expected: 'pass', actual: 'pass', ok: true }) }
  catch (e) { results.push({ name, expected: 'pass', actual: 'fail', ok: false, error: e.message }) }
}
function fail(name, fn, pattern) {
  try { fn(); results.push({ name, expected: 'fail', actual: 'pass', ok: false, error: 'unexpected pass' }) }
  catch (e) {
    const ok = pattern ? new RegExp(pattern, 'i').test(e.message) : true
    results.push({ name, expected: 'fail', actual: 'fail', ok, error: e.message })
  }
}
const basePkg = () => ({
  name: '@werden-science/dsh-agents',
  engines: { dsh: RANGE },
  dependencies: { '@werden-science/dsh-skills': '0.1.0', '@deepseek-ai/schemastery': '^3.20.1' },
  peerDependencies: { '@deepseek-ai/cordis': '~4.2.1', '@deepseek-ai/dsh-llm': RANGE, '@deepseek-ai/dsh-tools': RANGE },
  devDependencies: {
    '@deepseek-ai/cordis': '~4.2.1', '@deepseek-ai/dsh-llm': BASELINE, '@deepseek-ai/dsh-tools': BASELINE,
    '@deepseek-ai/dsh-scope': BASELINE, '@deepseek-ai/dsh-skill': BASELINE,
  },
})

// Release version validation (stable and Next).
pass('version: stable 0.2.0 accepted', () => validateReleaseVersion('0.2.0'))
pass('version: Next 0.2.0-next.20261226.1 accepted', () => validateReleaseVersion('0.2.0-next.20261226.1'))
fail('version: v-prefixed version rejected', () => validateReleaseVersion('v0.2.0'), 'invalid release version')
fail('version: build metadata rejected', () => validateReleaseVersion('0.2.0+build'), 'invalid release version')

// Range validation.
pass('range: valid bounded rc.1..<0.4 includes rc.4 baseline', () => validateCompatRange(RANGE, BASELINE))
pass('range: accepts baseline at lower bound inside range', () => validateCompatRange(RANGE, '0.3.0-rc.1'))
pass('range: bounded union excluding unverified alpha.3 is accepted', () => validateCompatRange('>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1', BASELINE))
fail('range: exact rc.4 (old hardcode) is not a bounded candidate range', () => validateCompatRange('0.3.0-rc.4', BASELINE), 'explicit lower and upper|explicit bounded')
fail('range: unbounded lower only rejected', () => validateCompatRange('>=0.3.0-rc.1', BASELINE), 'lower and upper|missing upper')
fail('range: unbounded upper only rejected', () => validateCompatRange('<=0.3.0-rc.4', BASELINE), 'lower and upper|missing lower')
fail('range: caret/tilde/wildcard rejected', () => validateCompatRange('^0.3.0', BASELINE), 'explicit bounded comparators')
fail('range: unbounded OR clause rejected', () => validateCompatRange('>=0.3.0-rc.1 <0.4.0-0 || >=1.0.0', BASELINE), 'explicit bounded|lower and upper')
fail('range: compile baseline outside range rejected', () => validateCompatRange('>=0.3.0-rc.1 <0.4.0-0', '0.4.0-rc.1'), 'baseline outside')
fail('range: build metadata baseline rejected', () => validateCompatRange(RANGE, '0.3.0-rc.4+build'), 'invalid compile')
fail('range: baseline below lower bound rejected', () => validateCompatRange(RANGE, '0.3.0-rc.0'), 'baseline outside')
fail('range: baseline above upper bound rejected', () => validateCompatRange('>=0.3.0-rc.1 <=0.3.0-rc.4', '0.3.0-rc.5'), 'baseline outside')

// Package host declaration validation (strategy B: peer=declared bounded range, dev=exact baseline).
pass('host: valid mixed peer-range + dev-exact package', () => validateHostRanges(basePkg(), release, BASELINE))
pass('host: valid pure-dev-only package', () => validateHostRanges({
  name: '@werden-science/dsh-experiment', engines: { dsh: RANGE },
  dependencies: {}, peerDependencies: { '@deepseek-ai/cordis': '~4.2.1' }, devDependencies: { '@deepseek-ai/cordis': '~4.2.1' },
}, release, BASELINE))
fail('host: engines exact rc.4 rejected', () => {
  const p = basePkg(); p.engines.dsh = '0.3.0-rc.4'; validateHostRanges(p, release, BASELINE)
}, 'wrong candidate engines')
fail('host: peer range exact rc.4 rejected', () => {
  const p = basePkg(); p.peerDependencies['@deepseek-ai/dsh-llm'] = '0.3.0-rc.4'; validateHostRanges(p, release, BASELINE)
}, 'explicit lower and upper|wrong host peer range')
fail('host: host dev widened to declared range rejected (old mirror rule retired)', () => {
  const p = basePkg(); p.devDependencies['@deepseek-ai/dsh-llm'] = RANGE; validateHostRanges(p, release, BASELINE)
}, 'wrong host dev baseline')
fail('host: host dev wrong baseline rc.3 rejected', () => {
  const p = basePkg(); p.devDependencies['@deepseek-ai/dsh-llm'] = '0.3.0-rc.3'; validateHostRanges(p, release, BASELINE)
}, 'wrong host dev baseline')
fail('host: host peer without dev baseline rejected', () => {
  const p = basePkg(); delete p.devDependencies['@deepseek-ai/dsh-llm']; validateHostRanges(p, release, BASELINE)
}, 'wrong host dev baseline')
fail('host: unbounded host peer range rejected', () => {
  const p = basePkg(); p.peerDependencies['@deepseek-ai/dsh-llm'] = '>=0.3.0-rc.1'; validateHostRanges(p, release, BASELINE)
}, 'explicit lower and upper|missing upper')
fail('host: host peer range not covering baseline rejected', () => {
  const p = basePkg()
  for (const field of ['peerDependencies', 'devDependencies']) p[field]['@deepseek-ai/dsh-llm'] = '>=0.3.0-rc.1 <=0.3.0-rc.3'
  validateHostRanges(p, release, BASELINE)
}, 'baseline outside')
fail('host: pure dev widened to range rejected', () => {
  const p = basePkg(); p.devDependencies['@deepseek-ai/dsh-scope'] = RANGE; validateHostRanges(p, release, BASELINE)
}, 'wrong host dev baseline')
fail('host: pure dev wrong baseline rc.3 rejected', () => {
  const p = basePkg(); p.devDependencies['@deepseek-ai/dsh-skill'] = '0.3.0-rc.3'; validateHostRanges(p, release, BASELINE)
}, 'wrong host dev baseline')
fail('host: dsh package in runtime dependencies rejected', () => {
  const p = basePkg(); p.dependencies['@deepseek-ai/dsh-llm'] = RANGE; validateHostRanges(p, release, BASELINE)
}, 'host package in runtime dependencies')
fail('host: cordis in runtime dependencies rejected', () => {
  const p = basePkg(); p.dependencies['@deepseek-ai/cordis'] = '~4.2.1'; validateHostRanges(p, release, BASELINE)
}, 'host package in runtime dependencies')
fail('host: workspace protocol rejected', () => {
  const p = basePkg(); p.devDependencies['@deepseek-ai/dsh-scope'] = 'workspace:*'; validateHostRanges(p, release, BASELINE)
}, 'invalid host range|workspace')

// Runtime plan must reject a host package as a runtime dependency.
fail('runtime: plan rejects host package in runtime closure', () => {
  const lock = `lockfileVersion: '9.0'
importers:
  packages/bundle/science:
    dependencies:
      '@deepseek-ai/dsh-llm':
        specifier: 0.3.0-rc.4
        version: 0.3.0-rc.4
snapshots: {}
packages: {}
`
  planRuntime(lock, [{ name: '@werden-science/dsh-science', version: '0.1.0', directory: 'packages/bundle/science', dependencies: { '@deepseek-ai/dsh-llm': '0.3.0-rc.4' } }])
}, 'host dependency')

// Source provenance against real git (temp repo).
const tmp = mkdtempSync(join(tmpdir(), 'werden-tool-provenance-'))
try {
  const git = (a) => spawnSync('git', ['-C', tmp, ...a], { encoding: 'utf8' })
  git(['init', '-q'])
  git(['config', 'user.name', 'Test'])
  git(['config', 'user.email', 'test@example.invalid'])
  writeFileSync(join(tmp, 'file.txt'), 'one\n')
  git(['add', 'file.txt']); git(['commit', '-q', '-m', 'one'])
  const head = git(['rev-parse', 'HEAD']).stdout.trim()
  pass('source: clean git HEAD matches source commit', () => assertSourceGit(tmp, head))
  fail('source: hand-filled different commit rejected', () => assertSourceGit(tmp, '1'.repeat(40)), 'HEAD does not match')
  writeFileSync(join(tmp, 'file.txt'), 'dirty\n')
  fail('source: dirty worktree rejected', () => assertSourceGit(tmp, head), 'dirty')
} finally { rmSync(tmp, { recursive: true, force: true }) }

if (args['source-git-dir'] && args['source-commit']) {
  pass('source: supplied source git HEAD matches', () => assertSourceGit(args['source-git-dir'], args['source-commit']))
  fail('source: supplied wrong commit rejected', () => assertSourceGit(args['source-git-dir'], '2'.repeat(40)), 'HEAD does not match')
}

// F7: wildcard exports may map `*` to a sub-path containing directories (jose@6.3.1 `./jws/*` types).
{
  const joseLike = {
    name: 'jose',
    exports: {
      './jws/*': {
        types: './dist/types/jws/*.d.ts',
        import: './dist/jws/*.js',
      },
    },
  }
  const presentFiles = new Set([
    'dist/types/jws/flattened/module.d.ts',
    'dist/jws/flattened/module.js',
  ])
  pass('exports: wildcard * matches files in nested directories (jose ./jws/*)', () => validateAssetPaths(joseLike, presentFiles))
  fail('exports: wildcard still rejects a missing target', () => validateAssetPaths(joseLike, new Set(['dist/types/jws/flattened/other.d.ts'])), 'missing export')
  fail('exports: unsafe traversal in a wildcard export is still rejected', () => validateAssetPaths({ name: 'bad', exports: { './x/*': './../secret/*' } }, presentFiles), 'unsafe asset path')
}

const summary = {
  schemaVersion: 1, kind: 'werden-science-compat-delivery-tool-validation', generatedAt: new Date().toISOString(),
  toolVersion: '1.0.0-compat.20261222', range: RANGE, compileBaseline: BASELINE,
  passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, results,
}
if (args.out) {
  mkdirSync(resolve(args.out, '..'), { recursive: true })
  writeFileSync(args.out, JSON.stringify(summary, null, 2) + '\n', 'utf8')
}
console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed, failures: results.filter(r => !r.ok) }, null, 2))
process.exitCode = summary.failed ? 1 : 0
