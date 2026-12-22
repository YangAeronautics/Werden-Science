import { execFile, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AGENT_UI_MOTION_DEST,
  AGENT_UI_THEMES_DEST,
  REGISTRY_ROOT_CANDIDATES,
  SYNC_LOCK_FILE,
  UI_KIT_THEME_VARS_REL,
  buildAgentUiThemeCss,
  buildAgentUiThemeVarsModule,
  checkUiSyncLock,
  collectAgentUiThemes,
  collectClosure,
  extractAgentUiMotionCss,
  extractAgentUiThemeMappingCss,
  loadRegistryCatalog,
  readUpstreamCommit,
  resolveRegistryRoot,
  rewriteRegistryImports,
  rewriteRegistryStrictTs,
  syncAgentUiGlobals,
  syncAgentUiThemes,
  syncRegistryDelta,
  syncRegistryItem,
  syncMaterialIntegration,
} from '../sync-shadcn-ui.mjs'

const CLOUD_MOUNT = '/agent/repos/Agent-UI/registry-web'
const CLONE_FALLBACK = '/tmp/refs/Agent-UI/registry-web'
const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

/** Fake `existsSync` that only reports the given registry roots as present. */
function onlyPresent(...roots: string[]): (path: string) => boolean {
  const present = new Set(roots.map(root => join(root, 'registry.json')))
  return path => present.has(path)
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('sync-shadcn-ui registry root resolution', () => {
  it('probes the cloud mount first, then the shallow-clone fallback, then the legacy local checkout', () => {
    expect(REGISTRY_ROOT_CANDIDATES.slice(0, 2)).toEqual([CLOUD_MOUNT, CLONE_FALLBACK])
    expect(REGISTRY_ROOT_CANDIDATES).toHaveLength(3)
  })

  it('auto-detects the Cursor Cloud Agent-UI mount when no override is set', () => {
    expect(resolveRegistryRoot({ env: {}, exists: onlyPresent(CLOUD_MOUNT, CLONE_FALLBACK) })).toBe(resolve(CLOUD_MOUNT))
  })

  it('falls back to the shallow clone only when the cloud mount has no registry.json', () => {
    expect(resolveRegistryRoot({ env: {}, exists: onlyPresent(CLONE_FALLBACK) })).toBe(resolve(CLONE_FALLBACK))
  })

  it('lets an explicit WERDEN_SHADCN_REGISTRY_DIR win even when detected checkouts exist', () => {
    const override = join(tmpdir(), 'custom-registry')
    expect(
      resolveRegistryRoot({
        env: { WERDEN_SHADCN_REGISTRY_DIR: `  ${override}  ` },
        exists: onlyPresent(CLOUD_MOUNT, CLONE_FALLBACK),
      }),
    ).toBe(resolve(override))
  })

  it('ignores a blank override and reports the first candidate when nothing is detected', () => {
    expect(resolveRegistryRoot({ env: { WERDEN_SHADCN_REGISTRY_DIR: '   ' }, exists: () => false })).toBe(
      resolve(CLOUD_MOUNT),
    )
  })

  it('fails loudly with the override hint and probed locations when registry.json is missing', () => {
    const emptyRoot = makeTempDir('werden-registry-empty-')
    expect(() => loadRegistryCatalog(emptyRoot)).toThrow('WERDEN_SHADCN_REGISTRY_DIR')
    expect(() => loadRegistryCatalog(emptyRoot)).toThrow(CLOUD_MOUNT)
  })
})


it('stores LF source hashes and output independently of upstream checkout line endings', () => {
  const file = 'registry/ui/example.ts'
  const source = 'export const a = 1\nexport const b = 2\n'
  const registryRoot = makeRegistry([{ name: 'example', files: [{ path: file, content: source.replace(/\n/g, '\r\n') }] }])
  const rootDir = makeTempDir('werden-lf-')
  syncRegistryItem('example', { registryRoot, rootDir })
  const lock = JSON.parse(readFileSync(join(rootDir, 'packages/client/ui-kit/ui-sync.lock.json'), 'utf8'))
  const hash = createHash('sha256').update(source).digest('hex')
  expect(lock.items.example.files[file]).toEqual({ sha256: hash, synced: hash })
  expect(checkUiSyncLock(rootDir)).toEqual([])
})

interface FixtureFile {
  path: string
  content: string
}

interface FixtureItem {
  name: string
  type?: string
  registryDependencies?: string[]
  files?: FixtureFile[]
}

function makeRegistry(items: FixtureItem[]): string {
  const registryRoot = makeTempDir('werden-registry-')
  for (const item of items) {
    for (const file of item.files ?? []) {
      mkdirSync(join(registryRoot, file.path, '..'), { recursive: true })
      writeFileSync(join(registryRoot, file.path), file.content, 'utf8')
    }
  }
  writeFileSync(
    join(registryRoot, 'registry.json'),
    JSON.stringify({
      items: items.map(item => ({
        name: item.name,
        type: item.type ?? 'registry:ui',
        registryDependencies: item.registryDependencies,
        files: item.files?.map(file => ({ path: file.path, type: 'registry:ui' })),
      })),
    }),
    'utf8',
  )
  return registryRoot
}

const BUTTON_CHAIN: FixtureItem[] = [
  {
    name: 'utils',
    type: 'registry:lib',
    files: [{ path: 'registry/lib/utils.ts', content: 'export const cn = (...parts: string[]) => parts.join(" ")\n' }],
  },
  {
    name: 'use-flag',
    type: 'registry:hook',
    files: [{ path: 'registry/hooks/use-flag.ts', content: 'export const useFlag = () => true\n' }],
  },
  {
    name: 'button',
    registryDependencies: ['utils', 'use-flag'],
    files: [
      {
        path: 'registry/ui/button.tsx',
        content: [
          'import { cn } from "@/registry/lib/utils"',
          "import { useFlag } from '@/registry/hooks/use-flag'",
          'import { variants } from "./button-variants"',
          'export const Button = () => cn(String(useFlag()), variants)',
          '',
        ].join('\n'),
      },
      { path: 'registry/ui/button-variants.ts', content: 'export const variants = "v"\n' },
    ],
  },
  { name: 'card', registryDependencies: ['button'], files: [{ path: 'registry/ui/card.tsx', content: 'export const Card = 1\n' }] },
]

const runFile = promisify(execFile)

/** Real Git fixtures; yield between Windows subprocesses so Vitest can deliver worker updates. */
async function commitFixture(dir: string, message: string): Promise<string> {
  const run = (...args: string[]) => runFile('git', args, { cwd: dir, encoding: 'utf8' })
  if (!existsSync(join(dir, '.git'))) await run('init', '-q')
  const empty = !existsSync(join(dir, 'registry-web'))
  if (!empty) await run('add', '--', 'registry-web')
  await run('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', ...(empty ? ['--allow-empty'] : []), '-m', message)
  return (await run('rev-parse', 'HEAD')).stdout.trim()
}

describe('pinned downstream integration', () => {
  it('replays the pinned blob and patch, isolates existing files, and rejects drift before writing', async () => {
    const repo = makeTempDir('werden-upstream-')
    const registryRoot = join(repo, 'registry-web')
    const source = join(registryRoot, 'registry/ui/demo.ts')
    mkdirSync(join(source, '..'), { recursive: true })
    writeFileSync(source, 'export const label = "upstream"\n')
    writeFileSync(join(registryRoot, 'registry.json'), JSON.stringify({ items: [{ name: 'demo', files: ['registry/ui/demo.ts'] }] }))
    const revision = await commitFixture(repo, 'pin')
    writeFileSync(source, 'dirty checkout\n')
    const rootDir = makeTempDir('werden-downstream-')
    const recipe = join(rootDir, 'scripts/ui-integrations/material-library')
    mkdirSync(recipe, { recursive: true })
    const patch = join(recipe, 'demo.patch')
    writeFileSync(patch, '--- a/demo.ts\n+++ b/demo.ts\n@@ -1 +1 @@\n-export const label = "upstream"\n+export const label = "integrated"\n')
    writeFileSync(join(recipe, 'plan.json'), JSON.stringify({ revision, items: { demo: 'demo.patch' } }))
    const options = { registryRoot, rootDir }
    const [dest] = syncMaterialIntegration(options)
    const lock = join(rootDir, 'packages/client/ui-kit/ui-sync.lock.json')
    const first = readFileSync(lock, 'utf8')
    expect(readFileSync(dest, 'utf8')).toBe('export const label = "integrated"\n')
    expect(checkUiSyncLock(rootDir)).toEqual([])
    syncMaterialIntegration(options)
    expect(readFileSync(lock, 'utf8')).toBe(first)
    expect(() => syncRegistryItem('demo', options)).toThrow(/integrated items/)
    writeFileSync(patch, 'invalid patch')
    expect(checkUiSyncLock(rootDir)).toEqual(['demo: integration patch differs from lock'])
    expect(() => syncMaterialIntegration(options)).toThrow(/demo.patch/)
    expect(readFileSync(lock, 'utf8')).toBe(first)
    expect(readFileSync(dest, 'utf8')).toContain('integrated')
  }, 180_000) // Exercises actual Windows Git subprocesses, including three replays.
})

describe('pinned deltas with existing owners and material recipes', () => {
  const shared = 'registry/ui/a.ts'
  const pinned = 'registry/ui/library.ts'
  const original = 'export const local = 0\n// a\n// b\n// c\nexport const upstream = 0\n'

  async function fixture({ localChange = true } = {}) {
    const repo = makeTempDir('werden-upstream-')
    const registryRoot = join(repo, 'registry-web')
    const rootDir = makeTempDir('werden-downstream-')
    const recipe = join(rootDir, 'scripts/ui-integrations/material-library')
    const patch = join(recipe, 'library.patch')
    const lock = join(rootDir, SYNC_LOCK_FILE)
    const catalog = join(registryRoot, 'registry.json')
    const source = join(registryRoot, shared)
    const library = join(registryRoot, pinned)
    const items = [
      { name: 'app', files: [shared], registryDependencies: ['library'] },
      { name: 'library', files: [pinned] },
    ]
    mkdirSync(join(registryRoot, 'registry/ui'), { recursive: true })
    mkdirSync(recipe, { recursive: true })
    writeFileSync(catalog, JSON.stringify({ items }))
    for (const file of [source, library]) writeFileSync(file, original)
    const base = await commitFixture(repo, 'base')
    // A downstream change absent from both upstream snapshots must survive a three-way merge.
    if (localChange) writeFileSync(source, original.replace('local = 0', 'local = 1'))
    const options = { rootDir, registryRoot }
    const [dest] = syncRegistryItem('app', options)
    writeFileSync(patch, '--- a/library.ts\n+++ b/library.ts\n@@ -1,2 +1,2 @@\n-export const local = 0\n+export const local = 2\n // a\n')
    writeFileSync(join(recipe, 'plan.json'), JSON.stringify({ revision: base, items: { library: 'library.patch' } }))
    const [pinnedDest] = syncMaterialIntegration(options)
    const data = JSON.parse(readFileSync(lock, 'utf8'))
    // A second item outside the closure also owns this physical path, with its own metadata.
    data.items.other = { note: 'retain owner', files: { [shared]: { ...data.items.app.files[shared], revision: base } } }
    writeFileSync(lock, JSON.stringify(data))
    writeFileSync(source, original.replace('upstream = 0', 'upstream = 1'))
    return { ...options, repo, source, library, base, dest: dest!, pinnedDest: pinnedDest!, lock, data, patch, catalog }
  }

  it('keeps the baseline, every owner and the full recipe; partial replay is byte-idempotent', async () => {
    const f = await fixture()
    const target = await commitFixture(f.repo, 'app change')
    const before = readFileSync(f.lock, 'utf8')
    expect(syncRegistryDelta('library', { ...f, target })).toEqual([])
    expect(readFileSync(f.lock, 'utf8')).toBe(before)
    expect(syncRegistryDelta('app', { ...f, target })).toEqual([f.dest])
    const result = readFileSync(f.dest, 'utf8')
    expect(result).toBe(original.replace('local = 0', 'local = 1').replace('upstream = 0', 'upstream = 1'))
    const text = readFileSync(f.lock, 'utf8')
    const next = JSON.parse(text)
    expect(next.upstreamCommit).toBe(f.data.upstreamCommit)
    expect(next.items.library).toEqual(f.data.items.library)
    expect(next.items.other.note).toBe('retain owner')
    expect(next.items.other.files[shared].revision).toBe(f.base)
    for (const owner of ['app', 'other']) {
      expect(next.items[owner].files[shared]).toMatchObject({
        synced: createHash('sha256').update(result).digest('hex'), upstreamBase: f.base, upstreamCommit: target,
      })
    }
    expect(syncRegistryDelta('app', { ...f, target })).toEqual([])
    syncMaterialIntegration(f)
    expect(readFileSync(f.lock, 'utf8')).toBe(text)
    expect(readFileSync(f.dest, 'utf8')).toBe(result)
    expect(checkUiSyncLock(f.rootDir)).toEqual([])
  }, 180_000)

  it('validates legacy patch-only entries offline and refuses to mix a recipe with a delta before any writes', async () => {
    const f = await fixture()
    writeFileSync(f.library, original.replace('upstream = 0', 'upstream = 2'))
    const target = await commitFixture(f.repo, 'app and library')
    const before = readFileSync(f.dest, 'utf8')
    const integrated = readFileSync(f.pinnedDest, 'utf8')
    expect(() => syncRegistryDelta('app', { ...f, target })).toThrow(/integrated items/)
    expect(readFileSync(f.lock, 'utf8')).toBe(JSON.stringify(f.data))
    f.data.items.library = { files: f.data.items.library.files }
    const legacy = JSON.stringify(f.data)
    writeFileSync(f.lock, legacy)
    expect(checkUiSyncLock(f.rootDir)).toEqual([])
    expect(() => syncRegistryItem('app', f)).toThrow(/integrated items/)
    expect(() => syncRegistryDelta('app', { ...f, target })).toThrow(/integrated items/)
    expect(readFileSync(f.lock, 'utf8')).toBe(legacy)
    expect(readFileSync(f.dest, 'utf8')).toBe(before)
    expect(readFileSync(f.pinnedDest, 'utf8')).toBe(integrated)
    writeFileSync(f.patch, 'changed patch')
    expect(checkUiSyncLock(f.rootDir)).toEqual(['library: integration patch differs from lock'])
  }, 180_000)

  it('rejects a stale revision or plan and does not erase a separate delta when replaying a recipe', async () => {
    const f = await fixture()
    const entry = f.data.items.library
    const lock = (replacement: object) => writeFileSync(f.lock, JSON.stringify({
      ...f.data, items: { ...f.data.items, library: replacement },
    }))
    for (const change of [{ revision: '0'.repeat(40) }, { plan: '0'.repeat(64) }, { integration: 'unknown' }]) {
      lock({ ...entry, ...change })
      expect(checkUiSyncLock(f.rootDir)).toEqual(['library: integration plan differs from lock'])
    }
    lock({ ...entry, files: { [pinned]: { ...entry.files[pinned], upstreamCommit: f.base } } })
    const before = readFileSync(f.lock, 'utf8')
    expect(() => syncMaterialIntegration(f)).toThrow(/separate lock/)
    expect(readFileSync(f.lock, 'utf8')).toBe(before)
    expect(readFileSync(f.pinnedDest, 'utf8')).toBe(original.replace('local = 0', 'local = 2'))
  }, 120_000)

  it('preserves the owner through a delete-then-add rename and leaves unrelated legacy entries intact', async () => {
    const f = await fixture({ localChange: false })
    const replacement = 'registry/ui/b.ts'
    delete f.data.items.other
    f.data.items.app.revision = f.base
    f.data.items.library = { files: f.data.items.library.files }
    writeFileSync(f.lock, JSON.stringify(f.data))
    rmSync(f.source)
    writeFileSync(join(f.registryRoot, replacement), original)
    writeFileSync(f.catalog, JSON.stringify({ items: [
      { name: 'app', files: [replacement] }, { name: 'library', files: [pinned] },
    ] }))
    const target = await commitFixture(f.repo, 'rename source')
    expect(syncRegistryDelta('app', { ...f, target })).toHaveLength(2)
    expect(existsSync(f.dest)).toBe(false)
    const next = JSON.parse(readFileSync(f.lock, 'utf8'))
    expect(next.items.library).toEqual(f.data.items.library)
    expect(next.items.app.revision).toBe(f.base)
    expect(Object.keys(next.items.app.files)).toEqual([replacement])
    expect(checkUiSyncLock(f.rootDir)).toEqual([])
  }, 120_000)

  it('normalizes full private registry URLs in registryDependencies during closure resolution', () => {
    const items = [
      { name: 'utils', files: ['registry/lib/utils.ts'] },
      { name: 'model-providers', files: ['registry/ui/model-providers.ts'] },
      {
        name: 'model-provider-mark',
        registryDependencies: [
          'http://localhost:3000/r/model-providers.json',
          'https://yangaeronautics.github.io/Agent-UI/r/utils.json',
        ],
        files: ['registry/ui/model-provider-mark.tsx'],
      },
    ]
    const closure = collectClosure('model-provider-mark', items)
    expect(closure.map(entry => entry.name)).toEqual(['model-provider-mark', 'model-providers', 'utils'])
  })

  it('does not delete a path owned outside the selected closure', async () => {
    const f = await fixture({ localChange: false })
    rmSync(f.source)
    writeFileSync(f.catalog, JSON.stringify({ items: [
      { name: 'app', registryDependencies: ['library'] }, { name: 'library', files: [pinned] },
    ] }))
    const target = await commitFixture(f.repo, 'remove app file')
    expect(() => syncRegistryDelta('app', { ...f, target })).toThrow(/other/)
    expect(readFileSync(f.lock, 'utf8')).toBe(JSON.stringify(f.data))
    expect(checkUiSyncLock(f.rootDir)).toEqual([])
  }, 120_000)
})

describe('sync-shadcn-ui closure collection', () => {
  const items = [
    { name: 'c', registryDependencies: [] },
    { name: 'a', registryDependencies: ['c', 'b'] },
    { name: 'b', registryDependencies: ['c'] },
    { name: 'loop-x', registryDependencies: ['loop-y'] },
    { name: 'loop-y', registryDependencies: ['loop-x'] },
    { name: 'broken', registryDependencies: ['ghost'] },
  ]

  it('returns the item and its transitive registryDependencies sorted by name', () => {
    expect(collectClosure('a', items).map(item => item.name)).toEqual(['a', 'b', 'c'])
    expect(collectClosure('c', items).map(item => item.name)).toEqual(['c'])
  })

  it('terminates on dependency cycles', () => {
    expect(collectClosure('loop-x', items).map(item => item.name)).toEqual(['loop-x', 'loop-y'])
  })

  it('throws naming the missing dependency and who required it', () => {
    expect(() => collectClosure('broken', items)).toThrow('"ghost" (required by "broken")')
    expect(() => collectClosure('nope', items)).toThrow('"nope" not found')
  })
})

describe('sync-shadcn-ui import rewriting', () => {
  const destRoot = resolve('virtual/ui-kit/src/client/registry').replaceAll('\\', '/')
  const knownFiles = new Set([
    `${destRoot}/ui/button.tsx`,
    `${destRoot}/ui/social-providers.ts`,
    `${destRoot}/lib/utils.ts`,
    `${destRoot}/hooks/use-flag.ts`,
    `${destRoot}/motion/text/shimmer.tsx`,
    `${destRoot}/blocks/agent-ui/workspace/workspace-data.ts`,
    `${destRoot}/blocks/agent-ui/workspace/panel/index.tsx`,
  ])
  const exists = (path: string) => knownFiles.has(path.replaceAll('\\', '/'))

  it('maps every registry alias family to a relative path with the real target extension', () => {
    const source = [
      'import { cn } from "@/registry/lib/utils"',
      "import { Button } from '@/registry/ui/button'",
      "import { useFlag } from '@/registry/hooks/use-flag'",
      "import { Shimmer } from '@/registry/motion/text/shimmer'",
      'import { data } from "@/registry/blocks/agent-ui/workspace/workspace-data"',
      "import type { Provider } from '@/registry/ui/social-providers'",
    ].join('\n')
    const out = rewriteRegistryImports(source, {
      fromFile: `${destRoot}/blocks/agent-ui/workspace/dashboard.tsx`,
      destRoot,
      exists,
    })
    expect(out).toBe(
      [
        'import { cn } from "../../../lib/utils.ts"',
        "import { Button } from '../../../ui/button.tsx'",
        "import { useFlag } from '../../../hooks/use-flag.ts'",
        "import { Shimmer } from '../../../motion/text/shimmer.tsx'",
        'import { data } from "./workspace-data.ts"',
        "import type { Provider } from '../../../ui/social-providers.ts'",
      ].join('\n'),
    )
  })

  it('adds ./ for sibling targets, covers export-from and dynamic import, and keeps third-party specifiers', () => {
    const out = rewriteRegistryImports(
      [
        "import { Button } from '@/registry/ui/button'",
        "export * from '@/registry/lib/utils'",
        "const lazy = () => import('@/registry/ui/button')",
        "import { clsx } from 'clsx'",
      ].join('\n'),
      { fromFile: `${destRoot}/ui/card.tsx`, destRoot, exists },
    )
    expect(out).toBe(
      [
        "import { Button } from './button.tsx'",
        "export * from '../lib/utils.ts'",
        "const lazy = () => import('./button.tsx')",
        "import { clsx } from 'clsx'",
      ].join('\n'),
    )
  })

  it('adds the real extension to extensionless relative imports and resolves directory indexes', () => {
    const fromFile = `${destRoot}/blocks/agent-ui/workspace/dashboard.tsx`
    const out = rewriteRegistryImports(
      [
        'import { data } from "./workspace-data"',
        "import { Panel } from './panel'",
        "import './styles.css'",
        "import { done } from './already.ts'",
      ].join('\n'),
      { fromFile, destRoot, exists },
    )
    expect(out).toBe(
      [
        'import { data } from "./workspace-data.ts"',
        "import { Panel } from './panel/index.tsx'",
        "import './styles.css'",
        "import { done } from './already.ts'",
      ].join('\n'),
    )
  })

  it('probes the file system by default and fails loudly on unresolvable targets', () => {
    const root = makeTempDir('werden-rewrite-')
    mkdirSync(join(root, 'ui'), { recursive: true })
    writeFileSync(join(root, 'ui/a.tsx'), '', 'utf8')
    const fromFile = join(root, 'ui/b.tsx')
    expect(rewriteRegistryImports("import a from '@/registry/ui/a'", { fromFile, destRoot: root })).toBe(
      "import a from './a.tsx'",
    )
    expect(() => rewriteRegistryImports("import a from '@/registry/ui/ghost'", { fromFile, destRoot: root })).toThrow(
      'cannot resolve "@/registry/ui/ghost"',
    )
    expect(() => rewriteRegistryImports("import a from './ghost'", { fromFile, destRoot: root })).toThrow(
      'cannot resolve relative import "./ghost"',
    )
  })
})

describe('sync-shadcn-ui item synchronization', () => {
  it('syncs the dependency closure into a path-preserving registry/ tree and records the lock file', () => {
    const registryRoot = makeRegistry(BUTTON_CHAIN)
    const workspaceRoot = makeTempDir('werden-workspace-')
    const destRoot = join(workspaceRoot, 'packages/client/ui-kit/src/client/registry')

    const written = syncRegistryItem('button', { registryRoot, rootDir: workspaceRoot })
    expect(written.sort()).toEqual(
      [
        join(destRoot, 'hooks/use-flag.ts'),
        join(destRoot, 'lib/utils.ts'),
        join(destRoot, 'ui/button-variants.ts'),
        join(destRoot, 'ui/button.tsx'),
      ].sort(),
    )
    expect(existsSync(join(destRoot, 'ui/card.tsx'))).toBe(false)
    expect(readFileSync(join(destRoot, 'ui/button.tsx'), 'utf8')).toBe(
      [
        'import { cn } from "../lib/utils.ts"',
        "import { useFlag } from '../hooks/use-flag.ts'",
        'import { variants } from "./button-variants.ts"',
        'export const Button = () => cn(String(useFlag()), variants)',
        '',
      ].join('\n'),
    )

    const lock = JSON.parse(readFileSync(join(workspaceRoot, 'packages/client/ui-kit/ui-sync.lock.json'), 'utf8'))
    expect(lock.upstreamCommit).toBe('unknown')
    expect(Object.keys(lock.items)).toEqual(['button', 'use-flag', 'utils'])
    const buttonSource = readFileSync(join(registryRoot, 'registry/ui/button.tsx'), 'utf8')
    expect(lock.items.button.files['registry/ui/button.tsx'].sha256).toBe(
      createHash('sha256').update(buttonSource).digest('hex'),
    )
    expect(Object.keys(lock.items.button.files)).toEqual(['registry/ui/button-variants.ts', 'registry/ui/button.tsx'])

    syncRegistryItem('card', { registryRoot, rootDir: workspaceRoot })
    const merged = JSON.parse(readFileSync(join(workspaceRoot, 'packages/client/ui-kit/ui-sync.lock.json'), 'utf8'))
    expect(Object.keys(merged.items)).toEqual(['button', 'card', 'use-flag', 'utils'])
  }, 30000)

  it('merges upstream replacements against the same strict TS output as initial sync', async () => {
    const repo = makeTempDir('werden-strict-delta-')
    const registryRoot = join(repo, 'registry-web')
    const rootDir = makeTempDir('werden-strict-output-')
    const file = 'registry/blocks/agent-ui/research-workbench/research-library.tsx'
    mkdirSync(join(registryRoot, 'registry/blocks/agent-ui/research-workbench'), { recursive: true })
    writeFileSync(join(registryRoot, 'registry.json'), JSON.stringify({ items: [{ name: 'library', files: [file] }] }))
    writeFileSync(join(registryRoot, file), 'const [degradedToastVisible, setDegradedToastVisible] = React.useState<boolean>(false)')
    const base = await commitFixture(repo, 'base')
    const [dest] = syncRegistryItem('library', { registryRoot, rootDir })
    expect(readFileSync(dest!, 'utf8')).toContain('[, setDegradedToastVisible]')
    writeFileSync(join(registryRoot, file), 'export const replaced = true')
    const target = await commitFixture(repo, 'replacement')
    expect(syncRegistryDelta('library', { base, target, registryRoot, rootDir })).toEqual([dest])
    expect(readFileSync(dest!, 'utf8')).toBe('export const replaced = true')
    expect(checkUiSyncLock(rootDir)).toEqual([])
  }, 120000)

  it('applies only the pinned registry delta, preserving other locked downstream files', async () => {
    const repo = makeTempDir('werden-upstream-delta-')
    const registryRoot = join(repo, 'registry-web')
    const rootDir = makeTempDir('werden-downstream-delta-')
    mkdirSync(join(registryRoot, 'registry/ui'), { recursive: true })
    const files = ['registry/ui/example.ts', 'registry/ui/untouched.ts']
    writeFileSync(join(registryRoot, 'registry.json'), JSON.stringify({ items: [{ name: 'example', files }] }))
    const first = join(registryRoot, files[0]!), second = join(registryRoot, files[1]!)
    writeFileSync(first, 'export const version = 1\n')
    writeFileSync(second, 'export const preserved = false\n')
    const base = await commitFixture(repo, 'base')
    writeFileSync(second, 'export const preserved = true\n')
    const [changed, untouched] = syncRegistryItem('example', { registryRoot, rootDir })
    writeFileSync(first, 'export const version = 2\n')
    writeFileSync(second, 'export const preserved = false\n')
    const target = await commitFixture(repo, 'target')
    writeFileSync(first, 'throw new Error("dirty working copy")\n')
    expect(syncRegistryDelta('example', { base, target, registryRoot, rootDir })).toEqual([changed])
    expect(readFileSync(changed!, 'utf8')).toBe('export const version = 2\n')
    expect(readFileSync(untouched!, 'utf8')).toBe('export const preserved = true\n')
    expect(checkUiSyncLock(rootDir)).toEqual([])
  }, 120000)

  it('rejects unknown items, file-less items, missing dependencies and files outside registry/', () => {
    const registryRoot = makeRegistry([
      ...BUTTON_CHAIN,
      { name: 'theme-studio', type: 'registry:theme' },
      { name: 'orphan', registryDependencies: ['ghost'], files: [{ path: 'registry/ui/orphan.tsx', content: 'export {}\n' }] },
      { name: 'stray', files: [{ path: 'elsewhere/stray.tsx', content: 'export {}\n' }] },
    ])
    const workspaceRoot = makeTempDir('werden-workspace-')

    expect(loadRegistryCatalog(registryRoot).map((item: { name: string }) => item.name)).toContain('theme-studio')
    expect(() => syncRegistryItem('missing', { registryRoot, rootDir: workspaceRoot })).toThrow('not found')
    expect(() => syncRegistryItem('theme-studio', { registryRoot, rootDir: workspaceRoot })).toThrow('without source files')
    expect(() => syncRegistryItem('orphan', { registryRoot, rootDir: workspaceRoot })).toThrow('"ghost" (required by "orphan")')
    expect(() => syncRegistryItem('stray', { registryRoot, rootDir: workspaceRoot })).toThrow('not below registry/')
    expect(existsSync(join(workspaceRoot, 'packages/client/ui-kit/ui-sync.lock.json'))).toBe(false)
  })

  it('records the upstream commit when the registry sits in a git checkout and "unknown" otherwise', async () => {
    const checkout = makeTempDir('werden-upstream-')
    const head = await commitFixture(checkout, 'init')
    const registryRoot = join(checkout, 'registry-web')
    mkdirSync(registryRoot)
    expect(readUpstreamCommit(registryRoot)).toBe(head)

    const loose = makeTempDir('werden-loose-')
    expect(readUpstreamCommit(loose)).toBe('unknown')
    expect(readUpstreamCommit(join(loose, 'does-not-exist'))).toBe('unknown')
    // Real `git` child processes: several spawns of ~2 s each on a cold Windows host.
  }, 90_000)
})

describe('sync-shadcn-ui --check lock verification', () => {
  function syncedWorkspace(): { workspaceRoot: string; buttonPath: string } {
    const registryRoot = makeRegistry(BUTTON_CHAIN)
    const workspaceRoot = makeTempDir('werden-workspace-')
    syncRegistryItem('button', { registryRoot, rootDir: workspaceRoot })
    return {
      workspaceRoot,
      buttonPath: join(workspaceRoot, 'packages/client/ui-kit/src/client/registry/ui/button.tsx'),
    }
  }

  it('skips when nothing has been synced yet', () => {
    expect(checkUiSyncLock(makeTempDir('werden-workspace-'))).toEqual([])
  })

  it('passes on untouched synced files', () => {
    expect(checkUiSyncLock(syncedWorkspace().workspaceRoot)).toEqual([])
  })

  it('flags a hand-edited synced file and a deleted one', () => {
    const { workspaceRoot, buttonPath } = syncedWorkspace()
    writeFileSync(buttonPath, `${readFileSync(buttonPath, 'utf8')}// tweak\n`, 'utf8')
    expect(checkUiSyncLock(workspaceRoot)).toEqual([
      expect.stringContaining('src/client/registry/ui/button.tsx: differs from the hash'),
    ])

    rmSync(buttonPath)
    expect(checkUiSyncLock(workspaceRoot)).toEqual([expect.stringContaining('button.tsx: synced file of "button" is missing')])
  })

  it('exits non-zero from the CLI only when the lock does not match', () => {
    const script = resolve(import.meta.dirname, '../sync-shadcn-ui.mjs')
    const { workspaceRoot, buttonPath } = syncedWorkspace()
    const run = () => spawnSync(process.execPath, [script, '--check', '--root', workspaceRoot], { encoding: 'utf8' })

    expect(run().status).toBe(0)
    writeFileSync(buttonPath, 'export const Button = null\n', 'utf8')
    const failed = run()
    expect(failed.status).toBe(1)
    expect(failed.stderr).toContain('differs from the hash')

    const empty = spawnSync(process.execPath, [script, '--check', '--root', makeTempDir('werden-workspace-')], { encoding: 'utf8' })
    expect(empty.status).toBe(0)
  }, 30000)
})

describe('sync-shadcn-ui preview globals', () => {
  const GLOBALS = [
    '@import "tailwindcss";',
    '',
    '/* ============================================================================',
    ' * 4. 全局中文排版与界面精细化底座 (@layer base)',
    ' * ============================================================================ */',
    '@layer base {',
    '  h1 { color: red; }',
    '}',
    '',
    '/* ============================================================================',
    ' * 5. 轻量微动效关键帧（供 fx-agent-thinking 等零依赖动效原语使用）',
    ' * ============================================================================ */',
    '@keyframes fx-a { to { opacity: 1; } }',
    '.fx-a { animation: fx-a 1s linear infinite; }',
    '@media (prefers-reduced-motion: reduce) { .fx-a { animation: none !important; } }',
    '',
    '/* ============================================================================',
    ' * 6. 其他',
    ' * ============================================================================ */',
    '.other { color: blue; }',
    '',
  ].join('\n')

  function registryWithGlobals(content = GLOBALS): string {
    const registryRoot = makeRegistry([])
    mkdirSync(join(registryRoot, 'app'), { recursive: true })
    writeFileSync(join(registryRoot, 'app/globals.css'), content, 'utf8')
    return registryRoot
  }

  function writeLock(workspaceRoot: string, upstreamCommit: string): void {
    const lockPath = join(workspaceRoot, 'packages/client/ui-kit/ui-sync.lock.json')
    mkdirSync(join(workspaceRoot, 'packages/client/ui-kit'), { recursive: true })
    writeFileSync(lockPath, JSON.stringify({ upstreamCommit, items: {} }), 'utf8')
  }

  function addButtonChain(registryRoot: string): void {
    for (const item of BUTTON_CHAIN) {
      for (const file of item.files ?? []) {
        mkdirSync(join(registryRoot, file.path, '..'), { recursive: true })
        writeFileSync(join(registryRoot, file.path), file.content, 'utf8')
      }
    }
    writeFileSync(
      join(registryRoot, 'registry.json'),
      JSON.stringify({
        items: BUTTON_CHAIN.map(item => ({
          name: item.name,
          type: item.type ?? 'registry:ui',
          registryDependencies: item.registryDependencies,
          files: item.files?.map(file => ({ path: file.path, type: 'registry:ui' })),
        })),
      }),
      'utf8',
    )
  }

  it('slices only the motion section out of the preview globals', () => {
    const out = extractAgentUiMotionCss(GLOBALS)
    expect(out.startsWith('/* ============================================================================')).toBe(true)
    expect(out).toContain('* 5. 轻量微动效关键帧')
    expect(out).toContain('@keyframes fx-a')
    expect(out).toContain('prefers-reduced-motion')
    expect(out).not.toContain('@layer base')
    expect(out).not.toContain('.other')
    expect(out.endsWith('\n')).toBe(true)
  })

  it('fails loudly when the motion section is missing or unterminated', () => {
    expect(() => extractAgentUiMotionCss('h1 { color: red }')).toThrow('motion section')
    expect(() => extractAgentUiMotionCss(' * 5. 轻量微动效关键帧\n.fx-a { color: red }')).toThrow('does not start')
  })

  it('writes the motion stylesheet and records source and output hashes in the lock', () => {
    const registryRoot = registryWithGlobals()
    const workspaceRoot = makeTempDir('werden-workspace-')

    const written = syncAgentUiGlobals({ registryRoot, rootDir: workspaceRoot })
    expect(written).toBe(join(workspaceRoot, AGENT_UI_MOTION_DEST))
    const css = readFileSync(written, 'utf8')
    expect(css).toContain('Synced from Agent-UI registry-web/app/globals.css')
    expect(css).toContain('.fx-a { animation: fx-a 1s linear infinite; }')
    expect(css).toContain('prefers-reduced-motion')

    const lock = JSON.parse(readFileSync(join(workspaceRoot, 'packages/client/ui-kit/ui-sync.lock.json'), 'utf8'))
    expect(lock.globals.source).toBe('app/globals.css')
    expect(lock.globals.revision).toBe('working-tree')
    expect(lock.globals.sha256).toBe(createHash('sha256').update(GLOBALS).digest('hex'))
    expect(lock.globals.synced).toBe(createHash('sha256').update(css).digest('hex'))
    expect(checkUiSyncLock(workspaceRoot)).toEqual([])
  })

  it('prefers the locked upstream commit over a dirty working copy', async () => {
    const checkout = makeTempDir('werden-upstream-')
    const registryRoot = join(checkout, 'registry-web')
    mkdirSync(join(registryRoot, 'app'), { recursive: true })
    writeFileSync(join(registryRoot, 'registry.json'), JSON.stringify({ items: [] }), 'utf8')
    writeFileSync(join(registryRoot, 'app/globals.css'), GLOBALS, 'utf8')
    const head = await commitFixture(checkout, 'add globals')
    writeFileSync(join(registryRoot, 'app/globals.css'), GLOBALS.replace('.fx-a', '.fx-dirty'), 'utf8')

    const workspaceRoot = makeTempDir('werden-workspace-')
    writeLock(workspaceRoot, head)
    const written = syncAgentUiGlobals({ registryRoot, rootDir: workspaceRoot })

    const css = readFileSync(written, 'utf8')
    expect(css).toContain('fx-a')
    expect(css).not.toContain('fx-dirty')
    const lock = JSON.parse(readFileSync(join(workspaceRoot, 'packages/client/ui-kit/ui-sync.lock.json'), 'utf8'))
    expect(lock.globals.revision).toBe(head)
    expect(lock.upstreamCommit).toBe(head)
    // init + commit + rev-parse + `git show`, each a real child process.
  }, 120_000)

  it('flags a hand-edited motion stylesheet and keeps the entry when an item is synced later', () => {
    const registryRoot = registryWithGlobals()
    addButtonChain(registryRoot)
    const workspaceRoot = makeTempDir('werden-workspace-')

    const written = syncAgentUiGlobals({ registryRoot, rootDir: workspaceRoot })
    syncRegistryItem('button', { registryRoot, rootDir: workspaceRoot })
    const afterItem = JSON.parse(readFileSync(join(workspaceRoot, 'packages/client/ui-kit/ui-sync.lock.json'), 'utf8'))
    expect(Object.keys(afterItem.items).sort()).toEqual(['button', 'use-flag', 'utils'])
    expect(afterItem.globals.source).toBe('app/globals.css')

    writeFileSync(written, '/* hand edited */\n', 'utf8')
    expect(checkUiSyncLock(workspaceRoot)).toEqual([
      expect.stringContaining('agent-ui-motion.css: differs from the hash'),
    ])
    rmSync(written)
    expect(checkUiSyncLock(workspaceRoot)).toEqual([
      expect.stringContaining('agent-ui-motion.css: synced motion styles are missing'),
    ])
  })
})

describe('sync-shadcn-ui theme tokens', () => {
  const THEME_GLOBALS = [
    '@import "tailwindcss";',
    '',
    '/* ============================================================================',
    ' * 1. Tailwind v4 语义设计令牌映射 (@theme inline)',
    ' * ============================================================================ */',
    '@theme inline {',
    '  --font-sans: var(--font-ui-sans);',
    '  --radius-lg: var(--radius);',
    '  --color-background: var(--background);',
    '  --color-primary: var(--primary);',
    '}',
    '',
    '/* ============================================================================',
    ' * 2. 中英混排黄金字体栈与 Spacing 节奏阶梯（全局基准）',
    ' * ============================================================================ */',
    ':root { --spacing: 0.25rem; }',
    '',
  ].join('\n')

  const THEME_ITEMS = [
    {
      name: 'theme-mono',
      type: 'registry:theme',
      cssVars: {
        theme: { radius: '0.375rem' },
        light: { background: 'oklch(1 0 0)', sidebar: 'oklch(0.978 0 0)' },
        dark: { background: 'oklch(0.145 0 0)' },
      },
    },
    {
      name: 'theme-studio',
      type: 'registry:theme',
      cssVars: {
        theme: { radius: '0.625rem' },
        light: { background: 'oklch(1 0 0)', primary: 'oklch(0.205 0 0)' },
        dark: { background: 'oklch(0.105 0 0)' },
      },
    },
    { name: 'button', type: 'registry:ui' },
  ]

  function themeRegistryJson(items = THEME_ITEMS): string {
    return JSON.stringify({ items })
  }

  function writeThemeRegistry(items = THEME_ITEMS): string {
    const registryRoot = makeRegistry([])
    writeFileSync(join(registryRoot, 'registry.json'), themeRegistryJson(items), 'utf8')
    mkdirSync(join(registryRoot, 'app'), { recursive: true })
    writeFileSync(join(registryRoot, 'app/globals.css'), THEME_GLOBALS, 'utf8')
    return registryRoot
  }

  function writeLock(workspaceRoot: string, upstreamCommit: string): void {
    const lockPath = join(workspaceRoot, 'packages/client/ui-kit/ui-sync.lock.json')
    mkdirSync(join(workspaceRoot, 'packages/client/ui-kit'), { recursive: true })
    writeFileSync(lockPath, JSON.stringify({ upstreamCommit, items: {} }), 'utf8')
  }

  it('slices the @theme inline mapping out of the preview globals and fails loudly without it', () => {
    const out = extractAgentUiThemeMappingCss(THEME_GLOBALS)
    expect(out).toContain('@theme inline {')
    expect(out).toContain('--color-primary: var(--primary);')
    expect(out).not.toContain(':root')
    expect(out).not.toContain('--spacing')
    expect(() => extractAgentUiThemeMappingCss('h1 { color: red }')).toThrow('theme mapping section')
    expect(() => extractAgentUiThemeMappingCss(' * 1. mapping\n--color-x: red;')).toThrow('does not start')
  })

  it('collects the registry:theme items with studio first for the bare scope defaults', () => {
    const skins = collectAgentUiThemes(themeRegistryJson())
    expect(skins.map(skin => skin.name)).toEqual(['studio', 'mono'])
    expect(skins[0].theme.radius).toBe('0.625rem')
    expect(() => collectAgentUiThemes('{"items":[]}')).toThrow('no "registry:theme" items')
    expect(() => collectAgentUiThemes('not json')).toThrow('not valid JSON')
  })

  it('generates the mapping plus every skin palette with compound scope selectors', () => {
    const css = buildAgentUiThemeCss(THEME_GLOBALS, themeRegistryJson(), 'rev-1')
    expect(css).toContain('(rev-1)')
    expect(css).toContain('@theme inline {')
    expect(css).toContain('--color-primary: var(--primary);')
    // Studio supplies the bare scope defaults, and its dark selector also covers `.dark` alone.
    expect(css).toContain('[data-werden-ui],\n[data-werden-ui][data-theme="studio"] {')
    expect(css).toContain('  --radius: 0.625rem;')
    expect(css).toContain('[data-werden-ui].dark,\n[data-werden-ui][data-theme="studio"].dark {')
    // Named skins are compound so the attribute on the scope element itself matches.
    expect(css).toContain('[data-werden-ui][data-theme="mono"] {')
    expect(css).toContain('[data-werden-ui][data-theme="mono"].dark {')
    expect(css).toContain('--sidebar: oklch(0.978 0 0);')
    expect(css).not.toContain(':root')
    expect(css).not.toMatch(/\[data-werden-ui\] \[data-theme=/)
  })

  it('generates a typed palette module without a second hand-copied table', () => {
    const ts = buildAgentUiThemeVarsModule(themeRegistryJson(), 'rev-2')
    expect(ts).toContain('(rev-2)')
    expect(ts).toContain('"studio": {')
    expect(ts).toContain('"sidebar": "oklch(0.978 0 0)",')
    expect(ts).toContain('export type AgentUiSkin = keyof typeof AGENT_UI_CSS_VARS')
    expect(ts).toContain('satisfies Record<string, AgentUiCssVars>')
  })

  it('writes both theme files, records their hashes and flags hand edits or deletions', () => {
    const registryRoot = writeThemeRegistry()
    const workspaceRoot = makeTempDir('werden-workspace-')

    const written = syncAgentUiThemes({ registryRoot, rootDir: workspaceRoot })
    expect(written).toEqual([join(workspaceRoot, AGENT_UI_THEMES_DEST), join(workspaceRoot, UI_KIT_THEME_VARS_REL)])
    const css = readFileSync(written[0], 'utf8')
    const ts = readFileSync(written[1], 'utf8')
    expect(css).toContain('[data-werden-ui][data-theme="studio"]')
    expect(ts).toContain('AGENT_UI_CSS_VARS')

    const lock = JSON.parse(readFileSync(join(workspaceRoot, 'packages/client/ui-kit/ui-sync.lock.json'), 'utf8'))
    expect(lock.themes.source).toBe('registry.json')
    expect(lock.themes.revision).toBe('working-tree')
    expect(lock.themes.css).toBe(createHash('sha256').update(css).digest('hex'))
    expect(lock.themes.ts).toBe(createHash('sha256').update(ts).digest('hex'))
    expect(checkUiSyncLock(workspaceRoot)).toEqual([])

    writeFileSync(written[0], '/* hand edited */\n', 'utf8')
    expect(checkUiSyncLock(workspaceRoot)).toEqual([expect.stringContaining('agent-ui-themes.css: differs from the hash')])
    writeFileSync(written[0], css, 'utf8')
    rmSync(written[1])
    expect(checkUiSyncLock(workspaceRoot)).toEqual([expect.stringContaining('theme-vars.generated.ts: synced theme file is missing')])
  })

  it('prefers the locked upstream commit over a dirty working copy', async () => {
    const checkout = makeTempDir('werden-upstream-')
    const registryRoot = join(checkout, 'registry-web')
    mkdirSync(join(registryRoot, 'app'), { recursive: true })
    writeFileSync(join(registryRoot, 'registry.json'), themeRegistryJson(), 'utf8')
    writeFileSync(join(registryRoot, 'app/globals.css'), THEME_GLOBALS, 'utf8')
    const head = await commitFixture(checkout, 'add themes')
    writeFileSync(
      join(registryRoot, 'registry.json'),
      themeRegistryJson([
        {
          name: 'theme-studio',
          type: 'registry:theme',
          cssVars: { theme: { radius: '0.625rem' }, light: { background: 'oklch(0.99 0 0)' }, dark: {} },
        },
      ]),
      'utf8',
    )

    const workspaceRoot = makeTempDir('werden-workspace-')
    writeLock(workspaceRoot, head)
    const [cssPath] = syncAgentUiThemes({ registryRoot, rootDir: workspaceRoot })

    const css = readFileSync(cssPath, 'utf8')
    expect(css).toContain('--background: oklch(1 0 0);')
    expect(css).not.toContain('oklch(0.99 0 0)')
    const lock = JSON.parse(readFileSync(join(workspaceRoot, 'packages/client/ui-kit/ui-sync.lock.json'), 'utf8'))
    expect(lock.themes.revision).toBe(head)
    expect(lock.upstreamCommit).toBe(head)
    // init + commit + rev-parse + `git show`, each a real child process.
  }, 120_000)
})

describe('sync-shadcn-ui strict TypeScript rewrites', () => {
  it('rewrites underline-tabs optional activeValue spread and is idempotent', () => {
    const upstream = [
      '    <UnderlineMenuBarContext.Provider',
      '      value={{',
      '        size,',
      '        tone,',
      '        activeValue,',
      '        openValue: currentMenu,',
      '        openOnHover,',
      '      }}',
      '    >',
    ].join('\n')

    const once = rewriteRegistryStrictTs(upstream, 'registry/ui/underline-tabs.tsx')
    expect(once).toBe(
      [
        '    <UnderlineMenuBarContext.Provider',
        '      value={{',
        '        size,',
        '        tone,',
        '        ...(activeValue !== undefined ? { activeValue } : {}),',
        '        openValue: currentMenu,',
        '        openOnHover,',
        '      }}',
        '    >',
      ].join('\n'),
    )
    expect(rewriteRegistryStrictTs(once, 'registry/ui/underline-tabs.tsx')).toBe(once)
  })

  it('rewrites tex-visual-editor optional props while keeping narrowed CaretText onChange and is idempotent', () => {
    const upstream = [
      '<TexSurface',
      '  source={source}',
      '  files={files}',
      '  onChange={onChange}',
      '  onChangeFile={onChangeFile}',
      '/>',
      '<PreambleCard source={source} doc={doc} onChange={onChange} />',
      '<CaretText',
      '  text={node.text}',
      '  start={node.start}',
      '  end={node.end}',
      '  source={source}',
      '  onChange={onChange}',
      '/>',
      '<TexSurface',
      '  source={child}',
      '  onChange={onChangeFile ? (next) => onChangeFile(resolved, next) : undefined}',
      '  onChangeFile={onChangeFile}',
      '/>',
    ].join('\n')

    const once = rewriteRegistryStrictTs(upstream, 'registry/blocks/agent-ui/tex-visual-editor.tsx')
    expect(once).toBe(
      [
        '<TexSurface',
        '  source={source}',
        '  {...(files ? { files } : {})}',
        '  {...(onChange ? { onChange } : {})}',
        '  {...(onChangeFile ? { onChangeFile } : {})}',
        '/>',
        '<PreambleCard source={source} doc={doc} {...(onChange ? { onChange } : {})} />',
        '<CaretText',
        '  text={node.text}',
        '  start={node.start}',
        '  end={node.end}',
        '  source={source}',
        '  onChange={onChange}',
        '/>',
        '<TexSurface',
        '  source={child}',
        '  {...(onChangeFile ? { onChange: (next) => onChangeFile(resolved, next) } : {})}',
        '  {...(onChangeFile ? { onChangeFile } : {})}',
        '/>',
      ].join('\n'),
    )
    expect(rewriteRegistryStrictTs(once, 'registry/blocks/agent-ui/tex-visual-editor.tsx')).toBe(once)
  })

  it('rewrites tex-document indexed access to at(-1)?.end and is idempotent', () => {
    const upstream = [
      'function readCall(args: Piece[], cursor: number) {',
      '  const end = args.length > 0 ? args[args.length - 1].end : cursor',
      '  return end',
      '}',
    ].join('\n')

    const once = rewriteRegistryStrictTs(upstream, 'registry/lib/tex-document.ts')
    expect(once).toBe(
      [
        'function readCall(args: Piece[], cursor: number) {',
        '  const end = args.at(-1)?.end ?? cursor',
        '  return end',
        '}',
      ].join('\n'),
    )
    expect(rewriteRegistryStrictTs(once, 'registry/lib/tex-document.ts')).toBe(once)
  })

  it('leaves unrelated registry files untouched and records strict-TS output hash on sync', () => {
    const samples = [
      'tone,\nactiveValue,\nopenValue: currentMenu,',
      '  files={files}\n  onChange={onChange}\n  onChangeFile={onChangeFile}',
      'const end = args.length > 0 ? args[args.length - 1].end : cursor',
    ].join('\n')

    for (const relPath of ['registry/ui/button.tsx', 'registry/ui/carousel.tsx', 'registry/lib/utils.ts']) {
      expect(rewriteRegistryStrictTs(samples, relPath)).toBe(samples)
    }

    const upstream = 'const ctx = {\n  tone,\n  activeValue,\n  openValue: currentMenu,\n}\n'
    const registryRoot = makeRegistry([
      { name: 'underline-tabs', files: [{ path: 'registry/ui/underline-tabs.tsx', content: upstream }] },
    ])
    const rootDir = makeTempDir('werden-strict-ts-')
    const [dest] = syncRegistryItem('underline-tabs', { registryRoot, rootDir })
    const output = readFileSync(dest!, 'utf8')
    expect(output).toContain('...(activeValue !== undefined ? { activeValue } : {}),')
    expect(checkUiSyncLock(rootDir)).toEqual([])
  })
})
