import { existsSync, globSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../..')

interface Manifest {
  name?: string
  private?: boolean
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}

function readManifest(dir: string): Manifest {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest
}

function containingNodeModules(dir: string): string {
  const parent = dirname(dir)
  return basename(parent).startsWith('@') ? dirname(parent) : parent
}

function resolveDependencyDir(fromDir: string, name: string): string | undefined {
  const segments = name.split('/')
  const actual = realpathSync(fromDir)
  const candidates = [
    join(actual, 'node_modules', ...segments),
    join(containingNodeModules(actual), ...segments),
    join(root, 'node_modules', ...segments),
  ]
  return candidates.find(candidate => existsSync(join(candidate, 'package.json')))
}

describe('production dependency closure', () => {
  it('no longer installs client-only through any public package runtime dependencies', () => {
    const manifests = globSync('packages/*/*/package.json', { cwd: root }).map(rel => {
      const dir = join(root, dirname(rel))
      return { dir, manifest: readManifest(dir) }
    })
    const byName = new Map(manifests.filter(entry => entry.manifest.name).map(entry => [entry.manifest.name!, entry.dir]))
    const uiKit = manifests.find(entry => entry.manifest.name === '@werden-science/dsh-ui-kit')
    expect(uiKit).toBeDefined()
    expect(uiKit!.manifest.dependencies?.['react-aria-components']).toBeUndefined()
    expect(uiKit!.manifest.dependencies?.['client-only']).toBeUndefined()
    expect(uiKit!.manifest.devDependencies?.['react-aria-components']).toBeTypeOf('string')

    const publicEntries = manifests.filter(entry => entry.manifest.private !== true)
    const runtimeNames = new Set<string>()
    const visited = new Set<string>()
    for (const entry of publicEntries) {
      const queue = [entry.dir]
      while (queue.length > 0) {
        const dir = queue.pop()!
        if (visited.has(dir)) continue
        visited.add(dir)
        const manifest = readManifest(dir)
        for (const name of Object.keys(manifest.dependencies ?? {})) {
          runtimeNames.add(name)
          const depDir = byName.get(name) ?? resolveDependencyDir(dir, name)
          expect(depDir, `${manifest.name ?? dir} runtime dependency ${name} must be installed`).toBeDefined()
          queue.push(depDir!)
        }
      }
    }
    expect(runtimeNames.has('client-only')).toBe(false)
    expect(runtimeNames.has('react-aria-components')).toBe(false)
  }, 30_000) // Cold-cache dependency traversal on Windows can exceed Vitest's 5s default.
})
