import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  REQUIRED_GATE_TOOLCHAIN,
  checkNodeRequirement,
  checkPnpmOnPath,
  checkTzUtc,
  evaluateNodeVersion,
  runGatePreflight,
} from '../gate-preflight.mjs'

const WORKSPACE_ROOT = resolve(import.meta.dirname, '../..')
const NODE_RANGE = '^24.22.3 || >=26.13.1'
const tempDirs: string[] = []
const READY = {
  nodeVersion: 'v24.22.3',
  tz: 'UTC',
  timezoneOffsetMinutes: 0,
  pnpmCheck: () => [] as string[],
}

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function writeFile(path: string, content = ''): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
}

function makeReadyWorkspace(nodeRange = NODE_RANGE): string {
  const root = makeDir('werden-gate-preflight-')
  writeJson(join(root, 'package.json'), {
    name: 'werden-gate-preflight-fixture',
    version: '0.2.0',
    private: true,
    type: 'module',
    engines: { node: nodeRange, dsh: '>=0.3.0-rc.1 <0.4.0-0' },
    devDependencies: {
      typescript: '^5.8.0',
      vitest: '^3.2.0',
      tsdown: '^0.12.0',
      'js-yaml': '^4.1.0',
      postcss: '^8.5.34',
      semver: '^7.8.6',
      '@deepseek-ai/cordis': '~4.2.1',
    },
  })
  writeFile(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*/*'\n")
  writeFile(join(root, 'node_modules/.modules.yaml'), 'hoistPattern: []\n')
  for (const rel of REQUIRED_GATE_TOOLCHAIN) {
    writeFile(join(root, 'node_modules', rel), rel.endsWith('.json') ? '{}\n' : '// fixture\n')
  }
  writeJson(join(root, 'packages/core/alpha/package.json'), {
    name: '@werden-science/alpha',
    version: '0.2.0',
    devDependencies: { 'dep-a': '1.0.0' },
  })
  mkdirSync(join(root, 'packages/core/alpha/node_modules/dep-a'), { recursive: true })
  writeJson(join(root, 'packages/community/forum/package.json'), {
    name: '@werden-science/dsh-forum',
    version: '0.2.0',
    private: true,
    dependencies: { 'dep-b': '1.0.0' },
  })
  mkdirSync(join(root, 'packages/community/forum/node_modules/dep-b'), { recursive: true })
  return root
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('gate preflight: Node.js engines.node fail-fast', () => {
  it('accepts released Node versions inside ^24.22.3 || >=26.13.1 and rejects everything else', () => {
    for (const version of ['v24.22.3', 'v24.23.0', 'v24.99.99', 'v26.13.1', 'v27.0.0']) {
      expect(evaluateNodeVersion(version, NODE_RANGE), version).toMatchObject({ ok: true, supported: true })
    }
    for (const version of ['v24.14.0', 'v24.22.2', 'v25.0.0', 'v26.13.0', 'v22.19.0', 'v26.13.1-rc.1']) {
      expect(evaluateNodeVersion(version, NODE_RANGE), version).toMatchObject({ ok: false, supported: true })
    }
    expect(evaluateNodeVersion('v24.22.3', '>=24.22.3 <25 || >=26.13.1').ok).toBe(true)
    expect(evaluateNodeVersion('v25.1.0', '>=24.22.3 <25 || >=26.13.1').ok).toBe(false)
    expect(evaluateNodeVersion('v24.22.3', '^24.22.3 || >=26.13.1').ok).toBe(true)
  })

  it('returns a clear actionable error for a non-compliant Node and nothing for a compliant one', () => {
    expect(checkNodeRequirement('v24.22.3', NODE_RANGE)).toEqual([])
    const errors = checkNodeRequirement('v24.14.0', NODE_RANGE, { execPath: 'C:/node/node.exe' })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('Node.js v24.14.0 does not satisfy package.json engines.node')
    expect(errors[0]).toContain('^24.22.3 || >=26.13.1')
    expect(errors[0]).toContain('pnpm run gate')
    expect(errors[0]).toContain('C:/node/node.exe')
    expect(checkNodeRequirement('v24.14.0', undefined).join('\n')).toMatch(/engines\.node.*could not be verified/)
  })
})

describe('gate preflight: dependency readiness and workspace version lockstep', () => {
  it('passes on a ready workspace with compliant Node and private packages in lockstep', () => {
    const root = makeReadyWorkspace()
    expect(runGatePreflight(root, READY)).toEqual([])
    // Real repository must also pass with a compliant Node version.
    expect(runGatePreflight(WORKSPACE_ROOT, READY)).toEqual([])
  })

  it('fails fast on the wrong Node even when dependencies otherwise look ready', () => {
    const root = makeReadyWorkspace()
    const errors = runGatePreflight(root, { ...READY, nodeVersion: 'v24.14.0' })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/Node\.js v24\.14\.0 does not satisfy package\.json engines\.node/)
    expect(errors[0]).toMatch(/v24\.22\.3/)
  })

  it('reports missing node_modules and an unfinished pnpm install with clear remediation', () => {
    const noModules = makeReadyWorkspace()
    rmSync(join(noModules, 'node_modules'), { recursive: true, force: true })
    const missingErrors = runGatePreflight(noModules, READY)
    expect(missingErrors.some(error => /node_modules\/: missing/.test(error))).toBe(true)
    expect(missingErrors.some(error => /pnpm install --frozen-lockfile/.test(error))).toBe(true)

    const unfinished = makeReadyWorkspace()
    rmSync(join(unfinished, 'node_modules/.modules.yaml'), { force: true })
    const unfinishedErrors = runGatePreflight(unfinished, READY)
    expect(unfinishedErrors.some(error => /node_modules\/\.modules\.yaml: missing or empty/.test(error))).toBe(true)
    expect(unfinishedErrors.some(error => /pnpm install has not completed/.test(error))).toBe(true)
  })

  it('reports missing root toolchain entries and missing direct dependencies of root and workspace packages', () => {
    const root = makeReadyWorkspace()
    rmSync(join(root, 'node_modules/typescript/bin/tsc'), { force: true })
    rmSync(join(root, 'node_modules/semver'), { recursive: true, force: true })
    rmSync(join(root, 'packages/core/alpha/node_modules/dep-a'), { recursive: true, force: true })
    rmSync(join(root, 'packages/community/forum/node_modules'), { recursive: true, force: true })
    const errors = runGatePreflight(root, READY)
    expect(errors.some(error => /missing required toolchain entries.*typescript\/bin\/tsc.*semver\/package\.json/.test(error))).toBe(true)
    expect(errors.some(error => /missing 1 root dependencies \(semver\)/.test(error))).toBe(true)
    expect(errors.some(error => /missing 1 workspace dependencies.*packages\/core\/alpha: dep-a/.test(error))).toBe(true)
    expect(errors.some(error => /packages\/community\/forum\/node_modules: missing/.test(error))).toBe(true)
  })

  it('rejects private @werden-science/dsh-forum version drift from root before any gate runs', () => {
    const root = makeReadyWorkspace()
    const forumPath = join(root, 'packages/community/forum/package.json')
    writeJson(forumPath, { ...JSON.parse(readFileSync(forumPath, 'utf8')), version: '0.1.0' })
    const errors = runGatePreflight(root, READY)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('packages/community/forum/package.json: private package @werden-science/dsh-forum')
    expect(errors[0]).toContain('version "0.1.0" must match root version "0.2.0"')
    expect(errors[0]).toContain('release-version.mjs bump')
  })

  it('rejects a public package version drift too', () => {
    const root = makeReadyWorkspace()
    const alphaPath = join(root, 'packages/core/alpha/package.json')
    writeJson(alphaPath, { ...JSON.parse(readFileSync(alphaPath, 'utf8')), version: '0.2.1' })
    const errors = runGatePreflight(root, READY)
    expect(errors.some(error => /public package @werden-science\/alpha version "0\.2\.1" must match root version "0\.2\.0"/.test(error))).toBe(true)
  })

  it('fails fast when TZ is not UTC', () => {
    expect(checkTzUtc({ tz: 'UTC', timezoneOffsetMinutes: 0 })).toEqual([])
    expect(checkTzUtc({ tz: '', timezoneOffsetMinutes: 0 })).toEqual([])
    const errors = checkTzUtc({ tz: 'America/Los_Angeles', timezoneOffsetMinutes: 480 })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/TZ must be UTC/)
    const root = makeReadyWorkspace()
    expect(runGatePreflight(root, { ...READY, tz: 'Asia/Shanghai', timezoneOffsetMinutes: -480 }).some(error => /TZ must be UTC/.test(error))).toBe(true)
  })

  it('fails fast when pnpm is missing from PATH', () => {
    const errors = checkPnpmOnPath({
      spawn: () => ({ error: new Error('not found'), status: 1, stdout: '', stderr: '' }),
      platform: 'linux',
    })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/pnpm is not on PATH/)
    const root = makeReadyWorkspace()
    expect(runGatePreflight(root, { ...READY, pnpmCheck: () => ['pnpm is not on PATH'] }).some(error => /pnpm is not on PATH/.test(error))).toBe(true)
  })
})

describe('gate preflight CLI and dsh-gate integration', () => {
  it('gate-preflight CLI exits 1 with the Node error and never prints PASS for a non-compliant fixture', () => {
    const root = makeReadyWorkspace('>=99.0.0')
    const result = spawnSync(process.execPath, [join(WORKSPACE_ROOT, 'scripts/gate-preflight.mjs'), '--root', root, '--json'], {
      cwd: WORKSPACE_ROOT,
      encoding: 'utf8',
      env: { ...process.env, TZ: 'UTC' },
    })
    expect(result.status).toBe(1)
    const payload = JSON.parse(result.stdout)
    expect(payload.ok).toBe(false)
    expect(payload.errors.some((error: string) => /does not satisfy package\.json engines\.node ">=99\.0\.0"/.test(error))).toBe(true)
    expect(result.stdout).not.toContain('[PASS]')
  })

  it('gate-preflight CLI exits 0 for a ready, compliant fixture', () => {
    const root = makeReadyWorkspace()
    const result = spawnSync(process.execPath, [join(WORKSPACE_ROOT, 'scripts/gate-preflight.mjs'), '--root', root], {
      cwd: WORKSPACE_ROOT,
      encoding: 'utf8',
      env: { ...process.env, TZ: 'UTC' },
    })
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('[PASS] gate preflight: Node.js')
  })

  it('dsh-gate check stops at preflight before running any gate phase when Node is non-compliant', () => {
    const root = makeReadyWorkspace('>=99.0.0')
    // Make the workspace otherwise pass static gates so only the Node range fails.
    writeFile(join(root, 'tsconfig.base.json'), JSON.stringify({ compilerOptions: { paths: {} } }, null, 2))
    writeFile(join(root, 'tsconfig.base.client.json'), JSON.stringify({ compilerOptions: {} }, null, 2))
    writeFile(join(root, 'tsconfig.host.json'), JSON.stringify({ files: [], references: [] }, null, 2))
    writeFile(join(root, 'tsconfig.client.json'), JSON.stringify({ files: [], references: [] }, null, 2))
    const result = spawnSync(process.execPath, [join(WORKSPACE_ROOT, 'scripts/dsh-gate.mjs'), 'check', '--root', root, '--only', 'hierarchy'], {
      cwd: WORKSPACE_ROOT,
      encoding: 'utf8',
      env: { ...process.env, TZ: 'UTC' },
    })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('[FAIL] gate preflight')
    expect(result.stderr).toContain('does not satisfy package.json engines.node ">=99.0.0"')
    expect(result.stdout).not.toContain('[PASS] hierarchy')
    expect(result.stdout).not.toContain('[FAIL] hierarchy')
  })

  it('keeps the real workspace gate scripts wiring the zero-dependency preflight before dsh-gate', () => {
    const pkg = JSON.parse(readFileSync(join(WORKSPACE_ROOT, 'package.json'), 'utf8'))
    expect(pkg.scripts.gate).toBe('node scripts/gate-preflight.mjs && node scripts/dsh-gate.mjs check')
    expect(pkg.scripts['gate:static']).toBe('node scripts/gate-preflight.mjs && node scripts/dsh-gate.mjs check --skip pipeline')
    expect(existsSync(join(WORKSPACE_ROOT, 'scripts/gate-preflight.mjs'))).toBe(true)
  })
})
