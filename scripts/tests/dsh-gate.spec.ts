import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { beforeAll, afterEach, describe, expect, it } from 'vitest'
import {
  snapshotBuildInputs,
  checkBuildDrift,
  checkClientStylesheets,
  checkCordisSources,
  checkDocsAndTests,
  checkForbiddenPath,
  checkGlobalDependencies,
  checkHierarchy,
  checkManifests,
  checkTestSync,
  inspectClientBundleRequires,
  inspectScopedCss,
  inspectSourceFile,
  runBuiltArtifactSmoke,
  scaffoldPackage,
  validateBranchName,
  validateCommitMessage,
} from '../dsh-gate.mjs'
import { DSH_BUILD_BASELINE, DSH_DECLARED_RANGE, DSH_VERIFIED_RANGE } from '../../packages/core/contracts/src/dsh-compatibility.ts'

const WORKSPACE_ROOT = resolve(import.meta.dirname, '../..')
const tempDirs: string[] = []

function makeTempWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'werden-gate-test-'))
  tempDirs.push(dir)
  writeFileSync(join(dir, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*/*'\n", 'utf8')
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify(
      {
        name: 'werden-science-fixture',
        version: '0.1.0',
        private: true,
        type: 'module',
        werden: {
          scope: '@werden-science',
          repositoryUrl: 'git+https://github.com/YangAeronautics/Werden-Science.git',
        },
      },
      null,
      2,
    ),
    'utf8',
  )
  writeFileSync(join(dir, 'tsconfig.base.json'), JSON.stringify({ compilerOptions: { paths: {} } }, null, 2), 'utf8')
  writeFileSync(join(dir, 'tsconfig.base.client.json'), JSON.stringify({ compilerOptions: {} }, null, 2), 'utf8')
  writeFileSync(join(dir, 'tsconfig.host.json'), JSON.stringify({ files: [], references: [] }, null, 2), 'utf8')
  writeFileSync(join(dir, 'tsconfig.client.json'), JSON.stringify({ files: [], references: [] }, null, 2), 'utf8')
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('dsh-gate CLI static & invariant checks', () => {
  it('compares pipeline input bytes including uncommitted and newly created sources', () => {
    const root = makeTempWorkspace()
    execFileSync('git', ['init', '-q'], { cwd: root })
    const before = snapshotBuildInputs(root)
    expect(checkBuildDrift(root, before)).toEqual([])
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'changed')
    writeFileSync(join(root, 'new.ts'), 'new')
    expect(checkBuildDrift(root, before).sort()).toEqual(['build drift: new.ts', 'build drift: pnpm-workspace.yaml'])
  }, 30000)

  it('inlines only the public contracts entry in clients (D11 G9)', () => {
    const check = (specifier: string) => inspectSourceFile('packages/client/example/src/view.ts', `import { x } from '${specifier}'`, { group: 'client' })
    expect(check('@werden-science/dsh-contracts')).toEqual([])
    expect(check('@werden-science/dsh-contracts-private').length).toBeGreaterThan(0)
    expect(check('@werden-science/dsh-workspace').length).toBeGreaterThan(0)
  })

  it('passes the hierarchy static gate on the real Werden-Science workspace', () => {
    expect(checkHierarchy(WORKSPACE_ROOT)).toEqual([])
  }, 30_000)

  it('passes the manifests static gate on the real Werden-Science workspace', () => {
    expect(checkManifests(WORKSPACE_ROOT)).toEqual([])
  }, 30_000)

  it('passes the cordis sources static gate on the real Werden-Science workspace', () => {
    expect(checkCordisSources(WORKSPACE_ROOT)).toEqual([])
  }, 30_000)

  it('passes the docs and tests static gate on the real Werden-Science workspace', () => {
    expect(checkDocsAndTests(WORKSPACE_ROOT)).toEqual([])
  }, 30_000) // Real-workspace filesystem scan; each case asserts correctness, not latency.

  it('keeps the real workspace repository hygiene files intact', () => {
    expect(existsSync(join(WORKSPACE_ROOT, '.gitattributes'))).toBe(true)
    expect(readFileSync(join(WORKSPACE_ROOT, '.gitattributes'), 'utf8')).toContain('* text=auto eol=lf')
    expect(readFileSync(join(WORKSPACE_ROOT, 'scripts/dsh-gate.mjs'), 'utf8').startsWith('#!')).toBe(false)
  }, 30_000)

  it('scaffolds compliant plugin, service, and bundle packages that immediately pass all static gates', () => {
    const root = makeTempWorkspace()
    scaffoldPackage(root, { group: 'core', name: 'paper-seam', role: 'service' })
    scaffoldPackage(root, { group: 'literature', name: 'paper-local', role: 'plugin' })
    scaffoldPackage(root, { group: 'bundle', name: 'literature-bundle', role: 'bundle' })

    expect(checkHierarchy(root)).toEqual([])
    expect(checkManifests(root)).toEqual([])
    expect(checkCordisSources(root)).toEqual([])
    expect(checkDocsAndTests(root)).toEqual([])
  })

  it('rejects a bundle that advertises support below the workspace baseline', () => {
    const root = makeTempWorkspace()
    const file = join(root,'package.json')
    const pkg = JSON.parse(readFileSync(file,'utf8'))
    pkg.engines = { node: '^24.22.3 || >=26.13.1', dsh: DSH_DECLARED_RANGE }
    writeFileSync(file, JSON.stringify(pkg))
    scaffoldPackage(root, { group:'bundle', name:'sample', role:'bundle' })
    expect(checkManifests(root)).toEqual([])
    const entry = join(root,'packages/bundle/sample/package.json')
    const manifest = JSON.parse(readFileSync(entry,'utf8'))
    manifest.engines.node = '>=22.0.0'
    writeFileSync(entry,JSON.stringify(manifest))
    expect(checkManifests(root).some(error => error.includes('engines.node must match'))).toBe(true)
  })

  it('requires shared workspace engines, canonical DSH peer ranges and baseline-pinned devDependencies', () => {
    const root = makeTempWorkspace()
    const rootFile = join(root, 'package.json')
    const pkg = JSON.parse(readFileSync(rootFile, 'utf8'))
    pkg.engines = { node: '^24.22.3 || >=26.13.1', dsh: DSH_DECLARED_RANGE }
    writeFileSync(rootFile, JSON.stringify(pkg))
    scaffoldPackage(root, { group: 'core', name: 'seam', role: 'service' })
    scaffoldPackage(root, { group: 'bundle', name: 'bundle-a', role: 'bundle' })
    expect(checkManifests(root)).toEqual([])

    const seamFile = join(root, 'packages/core/seam/package.json')
    const seam = JSON.parse(readFileSync(seamFile, 'utf8'))
    seam.peerDependencies['@deepseek-ai/dsh-tools'] = DSH_DECLARED_RANGE
    seam.devDependencies['@deepseek-ai/dsh-tools'] = DSH_BUILD_BASELINE
    writeFileSync(seamFile, JSON.stringify(seam))
    expect(checkManifests(root)).toEqual([])

    // DevDependencies must stay pinned to the exact build baseline, never mirror the declared peer range.
    seam.devDependencies['@deepseek-ai/dsh-tools'] = DSH_DECLARED_RANGE
    writeFileSync(seamFile, JSON.stringify(seam))
    expect(checkManifests(root).some(error => error.includes(`must stay pinned to the build baseline ${DSH_BUILD_BASELINE}`))).toBe(true)

    // DSH peers must cover the canonical declared 0.3 line, not only the verified sub-range.
    seam.devDependencies['@deepseek-ai/dsh-tools'] = DSH_BUILD_BASELINE
    seam.peerDependencies['@deepseek-ai/dsh-tools'] = DSH_VERIFIED_RANGE
    writeFileSync(seamFile, JSON.stringify(seam))
    expect(checkManifests(root).some(error => error.includes('must match the canonical declared DSH range'))).toBe(true)

    // A non-peer DSH devDependency must pin the same exact build baseline.
    seam.peerDependencies['@deepseek-ai/dsh-tools'] = DSH_DECLARED_RANGE
    seam.devDependencies['@deepseek-ai/dsh-extra'] = DSH_BUILD_BASELINE
    writeFileSync(seamFile, JSON.stringify(seam))
    expect(checkManifests(root)).toEqual([])
    seam.devDependencies['@deepseek-ai/dsh-extra'] = '0.3.0-rc.3'
    writeFileSync(seamFile, JSON.stringify(seam))
    expect(checkManifests(root).some(error => error.includes(`must pin the build baseline ${DSH_BUILD_BASELINE}`))).toBe(true)

    seam.peerDependencies['@deepseek-ai/dsh-tools'] = '>=0.3.0-rc.4'
    seam.devDependencies['@deepseek-ai/dsh-tools'] = '>=0.3.0-rc.4'
    seam.engines.dsh = '>=0.2.2-rc.5 <0.3.0-0'
    writeFileSync(seamFile, JSON.stringify(seam))
    const errors = checkManifests(root)
    expect(errors.some(error => error.includes('bounded SemVer range'))).toBe(true)
    expect(errors.some(error => error.includes('engines.dsh must match'))).toBe(true)

    // The root engines.dsh itself must stay on the canonical declared 0.3 line.
    pkg.engines.dsh = '0.3.0-rc.4'
    writeFileSync(rootFile, JSON.stringify(pkg))
    expect(checkManifests(root).some(error => error.includes('must equal the canonical declared DSH range'))).toBe(true)
  })

  it('rejects standalone global packages that depend on Werden and core packages that depend back', () => {
    const root = makeTempWorkspace()
    scaffoldPackage(root, { group: 'global', name: 'calc', role: 'plugin' })
    scaffoldPackage(root, { group: 'core', name: 'workspace', role: 'service' })
    expect(checkGlobalDependencies(root)).toEqual([])

    const globalManifest = join(root, 'packages/global/calc/package.json')
    const globalJson = JSON.parse(readFileSync(globalManifest, 'utf8'))
    globalJson.dependencies['@werden-science/dsh-workspace'] = 'workspace:*'
    writeFileSync(globalManifest, JSON.stringify(globalJson))
    writeFileSync(join(root, 'packages/global/calc/src/escape.ts'), "import { x } from '../../core/workspace/src/index.ts'\n", 'utf8')
    const coreManifest = join(root, 'packages/core/workspace/package.json')
    const coreJson = JSON.parse(readFileSync(coreManifest, 'utf8'))
    coreJson.dependencies['@werden-science/dsh-calc'] = 'workspace:*'
    writeFileSync(coreManifest, JSON.stringify(coreJson))

    const errors = checkGlobalDependencies(root)
    expect(errors.some(error => error.includes('must not depend on @werden-science/dsh-workspace'))).toBe(true)
    expect(errors.some(error => error.includes('leaves the global package'))).toBe(true)
    expect(errors.some(error => error.includes('must not depend on standalone global package'))).toBe(true)
    expect(checkHierarchy(root).some(error => error.includes('must not depend on @werden-science/dsh-workspace'))).toBe(true)
    expect(checkManifests(root).some(error => error.includes('must not depend on standalone global package'))).toBe(true)
  })

  it('rejects flat package.json inside packages/<group> (two-level hierarchy violation)', () => {
    const root = makeTempWorkspace()
    mkdirSync(join(root, 'packages/flat-pkg'), { recursive: true })
    writeFileSync(join(root, 'packages/flat-pkg/package.json'), '{"name":"bad"}', 'utf8')

    const errors = checkHierarchy(root)
    expect(errors.some(e => e.includes('pure container without package.json'))).toBe(true)
  })

  it('rejects missing @deepseek-ai/cordis peer/dev mirror and raw sibling version ranges', () => {
    const root = makeTempWorkspace()
    scaffoldPackage(root, { group: 'core', name: 'base-seam', role: 'service' })
    scaffoldPackage(root, { group: 'core', name: 'consumer-pkg', role: 'plugin' })

    const badManifestPath = join(root, 'packages/core/consumer-pkg/package.json')
    writeFileSync(
      badManifestPath,
      JSON.stringify(
        {
          name: '@werden-science/dsh-consumer-pkg',
          version: '0.2.0',
          publishConfig: { access: 'public' },
          repository: {
            type: 'git',
            url: 'git+https://github.com/YangAeronautics/Werden-Science.git',
            directory: 'packages/core/consumer-pkg',
          },
          type: 'module',
          main: 'lib/index.js',
          types: 'lib/types/index.d.ts',
          exports: { '.': { types: './lib/types/index.d.ts', default: './lib/index.js' } },
          files: ['lib/index.js', 'lib/types/**/*.d.ts', 'lib/types/**/*.d.ts.map', 'lib/**/*.js.map', 'src'],
          dependencies: {
            '@deepseek-ai/cordis': '^4.0.0',
            '@werden-science/dsh-base-seam': '^0.1.0',
          },
        },
        null,
        2,
      ),
      'utf8',
    )

    const errors = checkManifests(root)
    expect(errors.some(e => e.includes('must match root version'))).toBe(true)
    expect(errors.some(e => e.includes('must NOT be in "dependencies"'))).toBe(true)
    expect(errors.some(e => e.includes('must use "workspace:*"'))).toBe(true)
  })

  it('catches Cordis anti-patterns: extensionless imports, empty catch, waterfall missing next(), and process.env mutation', () => {
    const badSource = `
      import { helper } from './helper'
      export function apply(ctx: any) {
        process.env.FOO = 'bar'
        try {
          doA()
          doB()
        } catch {}
        ctx.on('tools/pre-execute', async (exec, next) => {
          console.log(exec)
        })
      }
    `
    const errors = inspectSourceFile('packages/core/demo/src/index.ts', badSource, { group: 'core' })
    expect(errors.some(e => e.includes('explicit .ts/.tsx extension'))).toBe(true)
    expect(errors.some(e => e.includes('mutating process.env'))).toBe(true)
    expect(errors.some(e => e.includes('empty catch'))).toBe(true)
    expect(errors.some(e => e.includes('waterfall listener'))).toBe(true)
  })

  it('enforces client CSS scope isolation (:root ban) and OKLCH token purity (hex/rgba ban)', () => {
    const leakyClientCode = `
      import { something } from 'node:fs'
      import { other } from '@werden-science/dsh-workbench/client'
      export const CSS = ':root { --bg: #ffffff; color: rgba(0, 0, 0, 0.5); }'
    `
    const errors = inspectSourceFile('packages/client/bad-ui/src/client/index.ts', leakyClientCode, {
      group: 'client',
    })
    expect(errors.some(e => e.includes('node:* builtin'))).toBe(true)
    expect(errors.some(e => e.includes('[data-werden-ui]'))).toBe(true)
    expect(errors.some(e => e.includes('hardcoded hex/rgb'))).toBe(true)
    expect(errors.some(e => e.includes('only use `import type`'))).toBe(true)
  })

  it('rejects bundle cordis.patch.yml rows missing id or using relative file paths', () => {
    const root = makeTempWorkspace()
    scaffoldPackage(root, { group: 'bundle', name: 'bad-bundle', role: 'bundle' })
    writeFileSync(
      join(root, 'packages/bundle/bad-bundle/cordis.patch.yml'),
      `- insert:\n    - name: './src/index.ts'\n`,
      'utf8',
    )
    const errors = checkCordisSources(root)
    expect(errors.some(e => e.includes('stable non-empty "id"'))).toBe(true)
    expect(errors.some(e => e.includes('npm package specifier'))).toBe(true)
  })

  it('enforces Git branch, Conventional Commits, secret path blocking, and same-commit test sync', () => {
    expect(validateBranchName('main')).toEqual([])
    expect(validateBranchName('feat/paper-graph')).toEqual([])
    expect(validateBranchName('Feature_BadBranch').length).toBe(1)

    // Cursor Cloud Agents are forced onto `cursor/<kebab-topic>-<id>`; the kebab rule itself is not relaxed.
    expect(validateBranchName('cursor/stage0-architecture-review-f819')).toEqual([])
    expect(validateBranchName('cursor/Stage0_Review')).toHaveLength(1)
    expect(validateBranchName('cursor/')).toHaveLength(1)
    expect(validateBranchName('cursor/nested/topic-f819')).toHaveLength(1)
    expect(validateBranchName('cursors/stage0-f819')).toHaveLength(1)
    expect(validateBranchName('wip/anything')[0]).toContain('cursor/<kebab-topic>-<id>')

    expect(validateCommitMessage('feat(science): add root bundle lifecycle')).toEqual([])
    expect(validateCommitMessage('update files').length).toBe(1)

    expect(checkForbiddenPath('.env.local')).toContain('.env secret file')
    expect(checkForbiddenPath('config/credentials.prod.json')).toContain('credential/private-key')
    expect(checkForbiddenPath('packages/bundle/science/lib/index.js')).toContain('build artifact')
    expect(checkForbiddenPath('packages/bundle/science/src/index.ts')).toBeUndefined()

    expect(checkTestSync(['packages/bundle/science/src/index.ts'])).toHaveLength(1)
    expect(
      checkTestSync([
        'packages/bundle/science/src/index.ts',
        'packages/bundle/science/tests/bundle-smoke.spec.ts',
      ]),
    ).toEqual([])
    expect(checkTestSync(['packages/bundle/science/src/index.ts'], 'docs(science): clarify JSDoc [no-behavior-change]')).toEqual([])
  })
})

describe('G1: scoped client stylesheet', () => {
  const GOOD = `
[data-werden-ui] { --background: oklch(0.99 0 0); }
[data-werden-ui] .p-4 { padding: 1rem; }
[data-werden-ui] .hover\\:p-2 { &:hover { padding: 0.5rem; } }
[data-werden-ui] *, [data-werden-ui] ::before { box-sizing: border-box; }
@media (width >= 48rem) { [data-werden-ui] .md\\:flex { display: flex; } }
@keyframes werden-spin { from { opacity: 0; } to { opacity: 1; } }
@property --tw-shadow { syntax: "*"; inherits: false; }
`

  it('accepts a fully scoped stylesheet', () => {
    expect(inspectScopedCss('lib/werden.css', GOOD)).toEqual([])
  })

  it.each([
    [':root { --a: 1 }', 'global ":root" rule'],
    ['html { color: red }', 'global "html" rule'],
    ['body { margin: 0 }', 'global "body" rule'],
    ['* { box-sizing: border-box }', 'bare "*" rule'],
    ['.p-4 { padding: 1rem }', 'selector ".p-4"'],
    ['[data-werden-ui] .a, .b { color: red }', 'selector ".b"'],
    ['@media (width >= 48rem) { .md\\:flex { display: flex } }', 'selector ".md\\:flex"'],
    ['[data-werden-ui] body { margin: 0 }', 'targets :root/html/body'],
    ['@keyframes spin { to { opacity: 1 } }', '@keyframes "spin" must be prefixed with "werden-"'],
  ])('rejects %s', (css, expected) => {
    const errors = inspectScopedCss('lib/werden.css', css)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain(expected)
  })

  it('checks every packages/client/*/lib/werden.css and skips packages without one', () => {
    const root = makeTempWorkspace()
    mkdirSync(join(root, 'packages/client/a/lib'), { recursive: true })
    mkdirSync(join(root, 'packages/client/b/lib'), { recursive: true })
    mkdirSync(join(root, 'packages/client/c/lib'), { recursive: true })
    writeFileSync(join(root, 'packages/client/a/lib/werden.css'), GOOD, 'utf8')
    writeFileSync(join(root, 'packages/client/b/lib/werden.css'), 'body { margin: 0 }', 'utf8')
    expect(checkClientStylesheets(root)).toEqual([expect.stringContaining('packages/client/b/lib/werden.css: global "body" rule')])
  })

  it('runs as part of the cordis gate', () => {
    const root = makeTempWorkspace()
    mkdirSync(join(root, 'packages/client/a/lib'), { recursive: true })
    writeFileSync(join(root, 'packages/client/a/lib/werden.css'), ':root { --x: 1 }', 'utf8')
    expect(checkCordisSources(root).some(e => e.includes('werden.css') && e.includes('[data-werden-ui]'))).toBe(true)
  })
})

describe('G2: client source colors', () => {
  const inspect = (path: string, code: string) => inspectSourceFile(path, code, { group: 'client' })

  it('still bans hex and rgb/rgba literals in hand-written client sources, host half included', () => {
    expect(inspect('packages/client/x/src/client/a.tsx', "const c = '#ff0000'").some(e => e.includes('hardcoded hex/rgb'))).toBe(true)
    expect(inspect('packages/client/x/src/index.ts', 'const c = `rgb(1 2 3)`').some(e => e.includes('hardcoded hex/rgb'))).toBe(true)
    expect(inspect('packages/client/x/src/client/a.tsx', "const c = 'oklch(0.5 0.1 200)'")).toEqual([])
  })

  it.each([
    'bg-black',
    'text-white',
    'bg-zinc-900',
    'hover:bg-black/50',
    'dark:md:border-t-white',
    'from-red-500',
    'ring-offset-white',
    'fill-sky-400',
    'bg-zinc-${shade}',
  ])('rejects the fixed-palette Tailwind class %s', cls => {
    const errors = inspect('packages/client/x/src/client/a.tsx', `export const v = <div className="p-2 ${cls}" />`)
    expect(errors.filter(e => e.includes('fixed-palette'))).toHaveLength(1)
  })

  it.each([
    'bg-background text-foreground border-border',
    'bg-primary/10 text-primary-foreground',
    'text-muted-foreground ring-ring/50',
    'whitespace-nowrap blackout-x text-whiteboard',
    'bg-[var(--card)] from-primary to-accent',
  ])('accepts semantic token classes "%s"', cls => {
    expect(inspect('packages/client/x/src/client/a.tsx', `export const v = <div className="${cls}" />`)).toEqual([])
  })

  it('exempts upstream social-color-logos brand icons from every color check', () => {
    const brand = "export const google = { fill: '#4285F4', stroke: 'rgb(1,2,3)', className: 'bg-white text-black' }"
    expect(inspect('packages/client/ui-kit/src/client/registry/ui/social-color-logos.ts', brand)).toEqual([])
    expect(inspect('packages/client/ui-kit/src/client/registry/ui/model-providers.ts', brand)).toEqual([])
    expect(inspect('packages/client/ui-kit/src/client/registry/ui/social-button.ts', brand).length).toBeGreaterThan(0)
  })

  it('ignores palette classes in comments and outside client packages', () => {
    expect(inspect('packages/client/x/src/client/a.ts', '// bg-black is banned\n/* text-white */\nexport const a = 1')).toEqual([])
    expect(inspectSourceFile('packages/core/x/src/index.ts', "export const a = 'bg-black'", { group: 'core' })).toEqual([])
  })
})

describe('G3: client bundle require allow-list', () => {
  const manifest = { dsh: { client: { platform: 'web', external: ['my-host-lib'] } } }
  const code = (...ids: string[]) => ids.map(id => `var x = require("${id}");`).join('\n')

  it('accepts the host seed modules and declared externals', () => {
    const seed = [
      'react',
      'react/jsx-runtime',
      'react-dom',
      'react-dom/client',
      '@deepseek-ai/cordis',
      'zod',
      '@tanstack/react-virtual',
      '@deepseek-ai/dsh-client-store',
      '@deepseek-ai/dsh-client-ui-slots',
      '@deepseek-ai/dsh-client-ui-primitives',
      '@deepseek-ai/dsh-client-ui-dockkit',
    ]
    expect(inspectClientBundleRequires('p/lib/client.js', code(...seed, 'my-host-lib'), manifest)).toEqual([])
  })

  it('ignores relative and node: specifiers', () => {
    expect(inspectClientBundleRequires('p/lib/client.js', code('./a.js', '../b', 'node:fs'), manifest)).toEqual([])
  })

  it('flags anything else, once per specifier', () => {
    const errors = inspectClientBundleRequires(
      'p/lib/client.js',
      code('lodash', 'lodash', '@deepseek-ai/dsh-client-resources', 'react-dom/server'),
      manifest,
    )
    expect(errors).toHaveLength(3)
    expect(errors[0]).toContain('require("lodash")')
    expect(errors.some(e => e.includes('dsh.client.external'))).toBe(true)
  })

  it('treats a missing dsh.client.external as an empty list', () => {
    expect(inspectClientBundleRequires('p/lib/client.js', code('my-host-lib'), { dsh: { client: { platform: 'web' } } })).toHaveLength(1)
  })
})

describe('built-artifact smoke for client bundles', () => {
  function makeClientArtifactWorkspace(clientCode: string, manifestExtra: Record<string, unknown> = {}): string {
    const root = makeTempWorkspace()
    const pkgDir = join(root, 'packages/client/fixture')
    mkdirSync(join(pkgDir, 'lib/types'), { recursive: true })
    writeFileSync(
      join(pkgDir, 'package.json'),
      JSON.stringify({ name: '@werden-science/dsh-fixture', version: '0.1.0', type: 'module', dsh: { client: { platform: 'web', ...manifestExtra } } }),
      'utf8',
    )
    writeFileSync(join(pkgDir, 'lib/index.js'), 'export function apply() {}\n', 'utf8')
    writeFileSync(join(pkgDir, 'lib/types/index.d.ts'), 'export declare function apply(): void\n', 'utf8')
    writeFileSync(join(pkgDir, 'lib/client.js'), clientCode, 'utf8')
    return root
  }

  const wrap = (body: string) =>
    [
      'window.__ModuleLoader__.load({',
      '  id: "@werden-science/dsh-fixture",',
      '  factory: (require) => {',
      '    const module = { exports: {} };',
      body,
      '    return { ...module.exports };',
      '  },',
      '});',
    ].join('\n')

  beforeAll(async () => { await import('jsdom') }, 30000)

  it('evaluates the real factory inside a jsdom window', async () => {
    const root = makeClientArtifactWorkspace(
      wrap(
        [
          '    const marker = window.document.createElement("div");',
          '    marker.setAttribute("data-werden-ui", "");',
          '    window.document.body.appendChild(marker);',
          '    if (!window.document.querySelector("[data-werden-ui]")) throw new Error("jsdom DOM missing");',
          '    module.exports.apply = () => marker;',
        ].join('\n'),
      ),
    )
    expect(await runBuiltArtifactSmoke(root)).toEqual([])
  })

  it('reports a factory that throws instead of crashing the gate', async () => {
    const root = makeClientArtifactWorkspace(wrap('    throw new Error("boom");'))
    const errors = await runBuiltArtifactSmoke(root)
    expect(errors).toEqual([expect.stringContaining('client module factory threw (boom)')])
  })

  it('fails on a require outside the host seed list and passes once it is declared in dsh.client.external', async () => {
    const body = '    const lib = require("my-host-lib");\n    module.exports.apply = () => lib;'
    const rejected = await runBuiltArtifactSmoke(makeClientArtifactWorkspace(wrap(body)))
    expect(rejected).toEqual([expect.stringContaining('require("my-host-lib") is not a host-seeded module')])
    expect(await runBuiltArtifactSmoke(makeClientArtifactWorkspace(wrap(body), { external: ['my-host-lib'] }))).toEqual([])
  })
})

describe('ui-sync lock in the cordis gate', () => {
  function writeLock(root: string, synced: string) {
    mkdirSync(join(root, 'packages/client/ui-kit/src/client/registry/ui'), { recursive: true })
    writeFileSync(join(root, 'packages/client/ui-kit/src/client/registry/ui/badge.tsx'), 'export const Badge = 1\n', 'utf8')
    writeFileSync(
      join(root, 'packages/client/ui-kit/ui-sync.lock.json'),
      JSON.stringify({
        upstreamCommit: 'unknown',
        items: { badge: { files: { 'registry/ui/badge.tsx': { sha256: 'a', synced } } } },
      }),
      'utf8',
    )
  }

  it('skips when the lock file does not exist yet', () => {
    expect(checkCordisSources(makeTempWorkspace())).toEqual([])
  })

  it('passes when synced files match the lock and fails on a hand edit', () => {
    const root = makeTempWorkspace()
    writeLock(root, createHash('sha256').update('export const Badge = 1\n').digest('hex'))
    expect(checkCordisSources(root)).toEqual([])

    writeFileSync(join(root, 'packages/client/ui-kit/src/client/registry/ui/badge.tsx'), 'export const Badge = 2\n', 'utf8')
    expect(checkCordisSources(root)).toEqual([expect.stringContaining('badge.tsx: differs from the hash')])
  })
})
