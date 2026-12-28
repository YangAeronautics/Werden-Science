import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { EXPECTED_PUBLIC_PACKAGES } from '../npm-publish-plan.mjs'
import {
  checkDshCompatibility,
  checkReleaseReadiness,
  inspectReleaseArchive,
  packRelease,
  tarCommand,
  validatePackedPackage,
} from '../release-preflight.mjs'
import {
  DSH_BUILD_BASELINE,
  DSH_DECLARED_RANGE,
  DSH_VERIFIED_RANGE,
} from '../../packages/core/contracts/src/dsh-compatibility.ts'

const tempDirs: string[] = []

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function writePackage(
  root: string,
  dir: string,
  manifest: Record<string, unknown>,
  files: Record<string, string> = {},
): void {
  const packageDir = join(root, dir)
  mkdirSync(join(packageDir, 'lib', 'types'), { recursive: true })
  mkdirSync(join(packageDir, 'src'), { recursive: true })
  writeJson(join(packageDir, 'package.json'), manifest)
  writeFileSync(join(packageDir, 'lib', 'index.js'), 'export const name = "fixture"\n', 'utf8')
  writeFileSync(join(packageDir, 'lib', 'types', 'index.d.ts'), 'export declare const name: string\n', 'utf8')
  writeFileSync(join(packageDir, 'src', 'index.ts'), 'export const name = "fixture"\n', 'utf8')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(packageDir, path, '..'), { recursive: true })
    writeFileSync(join(packageDir, path), content, 'utf8')
  }
}

function makeReleaseWorkspace(): string {
  const root = makeDir('werden-release-preflight-')
  // Resolve the real installed Cordis peer locally even on a cold pnpm store.
  // Only this disposable workspace gets the override; packed peers stay SemVer.
  const cordis = join(import.meta.dirname, '../../node_modules/@deepseek-ai/cordis').replaceAll('\\', '/')
  writeFileSync(join(root, 'pnpm-workspace.yaml'), [
    'packages:', "  - 'packages/*/*'", 'overrides:', `  '@deepseek-ai/cordis': ${JSON.stringify(`link:${cordis}`)}`, '',
  ].join('\n'), 'utf8')
  writeFileSync(join(root, 'LICENSE'), 'MIT fixture\n', 'utf8')
  writeJson(join(root, 'package.json'), {
    name: 'werden-release-fixture',
    version: '1.2.3',
    private: true,
    license: 'MIT',
    engines: { dsh: DSH_DECLARED_RANGE, node: '>=24.9.0' },
    repository: { type: 'git', url: 'git+https://example.invalid/werden-fixture.git' },
  })

  writePackage(root, 'packages/core/base', {
    name: '@werden-science/dsh-base',
    version: '1.2.3',
    license: 'MIT',
    type: 'module',
    main: 'lib/index.js',
    types: 'lib/types/index.d.ts',
    exports: { '.': { types: './lib/types/index.d.ts', default: './lib/index.js' } },
    files: ['lib/index.js', 'lib/types/**/*.d.ts', 'python'],
    engines: { dsh: DSH_DECLARED_RANGE, node: '>=24.9.0' },
    publishConfig: { access: 'public' },
    peerDependencies: { '@deepseek-ai/cordis': '^4.0.0' },
    devDependencies: { '@deepseek-ai/cordis': '^4.0.0' },
  }, {
    'python/werden_plot/pyproject.toml': '[project]\nname = "fixture"\n',
  })

  writePackage(root, 'packages/bundle/demo', {
    name: '@werden-science/dsh-demo',
    version: '1.2.3',
    license: 'MIT',
    type: 'module',
    main: 'lib/index.js',
    types: 'lib/types/index.d.ts',
    exports: { '.': { types: './lib/types/index.d.ts', default: './lib/index.js' } },
    files: ['lib/index.js', 'lib/types/**/*.d.ts', 'cordis.patch.yml'],
    publishConfig: { access: 'public' },
    dependencies: {
      '@werden-science/dsh-base': 'workspace:*',
    },
    peerDependencies: { '@deepseek-ai/cordis': '^4.0.0' },
    devDependencies: { '@deepseek-ai/cordis': '^4.0.0' },
    engines: { dsh: DSH_DECLARED_RANGE, node: '>=24.9.0' },
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }, {
    'cordis.patch.yml': '- insert:\n    - id: base\n      name: \'@werden-science/dsh-base\'\n',
  })

  return root
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
  }
})

describe('release preflight', () => {
  it('applies the DSH engines override and peer ranges', () => {
    const peerOnly = {
      name: '@werden-science/peer-only',
      manifest: {
        name: '@werden-science/peer-only',
        peerDependencies: { '@deepseek-ai/dsh-error': '0.2.2-rc.5' },
      },
    }
    const engineOverride = {
      name: '@werden-science/engine-override',
      manifest: {
        name: '@werden-science/engine-override',
        engines: { dsh: '>=0.2.2-rc.5 <0.4.0-0' },
        peerDependencies: { '@deepseek-ai/dsh-error': '0.2.2-rc.5' },
      },
    }

    expect(checkDshCompatibility([peerOnly], '0.2.2-rc.5')).toEqual([])
    expect(checkDshCompatibility([peerOnly], '0.3.0-rc.3')).toHaveLength(1)
    expect(checkDshCompatibility([engineOverride], '0.3.0-rc.3')).toEqual([])
    expect(checkDshCompatibility([{ manifest: { name: 'none', peerDependencies: { react: '^19.0.0' } } }], '0.3.0-rc.3')).toEqual([])
  })

  it('checks the public release closure without requiring workspace ranges in packed manifests', () => {
    const root = makeReleaseWorkspace()
    expect(checkReleaseReadiness(root)).toEqual([])
  })

  it('enforces strategy B manifests: declared 0.3 range in engines/peers, exact build baseline in devDependencies', () => {
    const root = makeReleaseWorkspace()
    const demoPath = join(root, 'packages/bundle/demo/package.json')
    const demo = JSON.parse(readFileSync(demoPath, 'utf8'))
    demo.peerDependencies['@deepseek-ai/dsh-error'] = DSH_VERIFIED_RANGE
    demo.devDependencies['@deepseek-ai/dsh-error'] = DSH_DECLARED_RANGE
    writeJson(demoPath, demo)
    const errors = checkReleaseReadiness(root)
    expect(errors.some(error => error.includes('peerDependencies["@deepseek-ai/dsh-error"] must be'))).toBe(true)
    expect(errors.some(error => error.includes(`must stay pinned to build baseline "${DSH_BUILD_BASELINE}"`))).toBe(true)

    demo.peerDependencies['@deepseek-ai/dsh-error'] = DSH_DECLARED_RANGE
    demo.devDependencies['@deepseek-ai/dsh-error'] = DSH_BUILD_BASELINE
    demo.engines.dsh = '>=0.2.2-rc.5 <0.3.0-0'
    writeJson(demoPath, demo)
    expect(checkReleaseReadiness(root).some(error => error.includes('engines.dsh must be'))).toBe(true)

    // Declared 0.3 line accepts rc.1–rc.5 and newer 0.3.x (runtime verified only for the single-source range), and rejects 0.4+ / pre-rc.1.
    const base = {
      name: '@werden-science/dsh-demo',
      manifest: { name: '@werden-science/dsh-demo', engines: { dsh: DSH_DECLARED_RANGE } },
    }
    for (const version of ['0.3.0-rc.1', '0.3.0-rc.4', '0.3.0-rc.5', '0.3.0', '0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1']) {
      expect(checkDshCompatibility([base], version), version).toEqual([])
    }
    for (const version of ['0.3.0-alpha.1', '0.4.0-alpha.3', '0.4.0']) {
      expect(checkDshCompatibility([base], version), version).toHaveLength(1)
    }
  })

  it('reads tarballs with the System32 bsdtar on Windows and PATH tar elsewhere', () => {
    // GNU tar from Git Bash parses `C:\\...` as a remote host, so Windows must not fall back to it.
    const root = makeDir('werden-tar-command-')
    mkdirSync(join(root, 'System32'))
    writeFileSync(join(root, 'System32', 'tar.exe'), '')
    expect(tarCommand({ SystemRoot: root }, 'win32')).toBe(join(root, 'System32', 'tar.exe'))
    expect(tarCommand({ SystemRoot: join(root, 'missing') }, 'win32')).toBe('tar')
    expect(tarCommand({ SystemRoot: root }, 'linux')).toBe('tar')
  })

  it('requires the full public-package release size and exact project MIT copies beside third-party licenses', () => {
    const repo = join(import.meta.dirname, '../..')
    const license = readFileSync(join(repo, 'LICENSE'))
    expect(license.toString()).toContain('Copyright (c) 2026 Werden Science Contributors')
    for (const dir of ['packages/core/skills', 'packages/literature/scansci']) {
      expect(readFileSync(join(repo, dir, 'LICENSE')).equals(license)).toBe(true)
    }
    const root = makeReleaseWorkspace()
    const meta = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    writeJson(join(root, 'package.json'), { ...meta, name: 'werden-science' })
    expect(checkReleaseReadiness(root)).toContainEqual(expect.stringContaining(`exactly ${EXPECTED_PUBLIC_PACKAGES} public packages`))
  })

  it('reads actual tar members: nested licenses cannot replace project MIT; reject wrong text, caches and lost attribution', () => {
    const root = makeDir('werden-release-archive-')
    const entry = { dir: 'packages/literature/scansci', manifest: { name: '@werden-science/dsh-scansci' } }
    const source = join(root, entry.dir)
    const pkg = join(root, 'package')
    const tarball = join(root, 'sample.tgz')
    const license = readFileSync(join(import.meta.dirname, '../../LICENSE'))
    writeFileSync(join(root, 'LICENSE'), license)
    for (const dir of [source, pkg]) {
      mkdirSync(join(dir, 'python/vendor'), { recursive: true })
      mkdirSync(join(dir, 'python/institutional'), { recursive: true })
      writeFileSync(join(dir, 'python/vendor/LICENSE'), 'Third-party MIT')
      writeFileSync(join(dir, 'python/institutional/NOTICE'), 'Third-party attribution')
    }
    function check() {
      const result = spawnSync(tarCommand(), ['-czf', tarball, '-C', root, 'package'], { encoding: 'utf8' })
      expect(result.status, result.stderr).toBe(0)
      return inspectReleaseArchive(tarball, root, entry).errors
    }
    expect(check()).toContainEqual(expect.stringContaining('exactly one package/LICENSE'))
    writeFileSync(join(pkg, 'LICENSE'), 'MIT License\nThird-party MIT')
    expect(check()).toContainEqual(expect.stringContaining('does not match repository LICENSE'))
    writeFileSync(join(pkg, 'LICENSE'), license)
    expect(check()).toEqual([])
    writeFileSync(join(pkg, 'python/institutional/NOTICE'), 'replaced')
    mkdirSync(join(pkg, 'python/vendor/__pycache__'))
    writeFileSync(join(pkg, 'python/vendor/__pycache__/unrelated.txt'), 'cache')
    writeFileSync(join(pkg, 'python/outside.pyc'), 'cache')
    const errors = check()
    expect(errors).toContainEqual(expect.stringContaining('NOTICE does not match third-party source'))
    expect(errors).toContainEqual(expect.stringContaining('__pycache__/unrelated.txt'))
    expect(errors).toContainEqual(expect.stringContaining('outside.pyc'))
  }, 120_000) // Four real archives and independent tar reads, as in the pack integration test.

  it('rejects missing packed runtime files, unresolved workspace ranges, and missing patch dependencies', () => {
    const errors = validatePackedPackage({
      sourceManifest: {
        name: '@werden-science/dsh-demo',
        version: '1.2.3',
        files: ['lib/index.js', 'lib/types/**/*.d.ts', 'cordis.patch.yml', 'python'],
        exports: {
          '.': { types: './lib/types/index.d.ts', default: './lib/index.js' },
          './missing': './missing.js',
        },
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
      packedManifest: {
        name: '@werden-science/dsh-demo',
        version: '1.2.3',
        dependencies: {
          '@werden-science/dsh-base': 'workspace:*',
          '@werden-science/dsh-absent': '1.2.3',
        },
      },
      packedFiles: ['package.json', 'lib/index.js', 'lib/types/index.d.ts', 'cordis.patch.yml'],
      releaseNames: new Set(['@werden-science/dsh-demo', '@werden-science/dsh-base']),
      readPatch: () => '- insert:\n  - name: "@werden-science/dsh-missing"\n  - name: "@werden-science/dsh-base"\n',
    })

    expect(errors.some(error => error.includes('still uses workspace protocol'))).toBe(true)
    expect(errors.some(error => error.includes('dsh-base is workspace:*, expected 1.2.3'))).toBe(true)
    expect(errors.some(error => error.includes('files entry "python" is not in the packed tarball'))).toBe(true)
    expect(errors.some(error => error.includes('export ./missing target "./missing.js" is not packed'))).toBe(true)
    expect(errors.some(error => error.includes('patch references @werden-science/dsh-missing'))).toBe(true)
    expect(errors.some(error => error.includes('dsh-absent is not in the release set'))).toBe(true)
  })

  it('packs a workspace fixture after rewriting internal dependencies to the release version', async () => {
    const root = makeReleaseWorkspace()
    const out = join(root, 'out')
    const install = spawnSync('pnpm', ['install', '--ignore-scripts', '--offline', '--lockfile=false'], {
      cwd: root,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    })
    expect(install.status, `${install.stderr ?? ''}\n${install.stdout ?? ''}`).toBe(0)
    const packed = packRelease(root, { outDir: out })

    expect(packed.errors).toEqual([])
    expect(packed.releaseDir).toBe(join(out, '1.2.3'))
    expect(packed.manifest?.packages).toHaveLength(2)
    const demo = packed.manifest?.packages.find(pkg => pkg.name === '@werden-science/dsh-demo')
    expect(demo?.dependencies['@werden-science/dsh-base']).toBe('1.2.3')
    expect(existsSync(join(packed.releaseDir, 'release-manifest.json'))).toBe(true)
    expect(existsSync(join(packed.releaseDir, 'SHA256SUMS'))).toBe(true)
    expect(packed.manifest?.packages.every(pkg => /^[a-f0-9]{64}$/.test(pkg.sha256))).toBe(true)
    expect(JSON.parse(readFileSync(join(packed.releaseDir, 'release-manifest.json'), 'utf8')).packages).toHaveLength(2)

    // A bad archive must prevent publication of even a partial receipt.
    const python = join(root, 'packages/core/base/python')
    mkdirSync(join(python, '__pycache__'))
    writeFileSync(join(python, '__pycache__/example.pyc'), 'not source')
    writeFileSync(join(root, 'packages/bundle/demo/LICENSE'), 'MIT fixture with the wrong copyright')
    const rejected = packRelease(root, { outDir: join(root, 'invalid') })
    expect(rejected.errors).toContainEqual(expect.stringContaining('forbidden Python cache'))
    expect(rejected.errors).toContainEqual(expect.stringContaining('does not match repository LICENSE'))
    expect(rejected.manifest).toBeNull()
    expect(existsSync(join(rejected.releaseDir, 'SHA256SUMS'))).toBe(false)
    expect(existsSync(join(rejected.releaseDir, 'release-manifest.json'))).toBe(false)
  }, 120_000)
})
