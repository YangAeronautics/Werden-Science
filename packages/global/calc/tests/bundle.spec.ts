import { readFileSync } from 'node:fs'
import { DEFAULT_SCHEMA, Type, load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

const schema = DEFAULT_SCHEMA.extend([
  new Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: text => text }),
])

type PatchRow = { id: string; name?: string; disabled?: boolean }

function insertRows(patchUrl: URL): PatchRow[] {
  const parsed = load(readFileSync(patchUrl, 'utf8'), { schema }) as Array<{ insert?: PatchRow[] }>
  return parsed.flatMap(operation => operation.insert ?? [])
}

function dependencyNames(manifest: Record<string, unknown>): string[] {
  const names: string[] = []
  for (const section of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const block = manifest[section]
    if (block && typeof block === 'object') names.push(...Object.keys(block as Record<string, string>))
  }
  return names
}

describe('@werden-science/dsh-calc installable bundle', () => {
  it('declares dsh.bundle and ships the patch in the published files list', () => {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      name: string
      files: string[]
      dsh?: { bundle?: { patch?: string } }
      engines?: { dsh?: string }
    }
    expect(manifest.name).toBe('@werden-science/dsh-calc')
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.files).toContain('cordis.patch.yml')
    expect(manifest.engines?.dsh).toBe('>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1')
  })

  it('does not depend on any other @werden-science package', () => {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as Record<string, unknown>
    expect(dependencyNames(manifest).filter(name => name.startsWith('@werden-science/'))).toEqual([])
  })

  it('inserts the werden-calc row with a bare package name', () => {
    const rows = insertRows(new URL('../cordis.patch.yml', import.meta.url))
    expect(rows).toEqual([{ id: 'werden-calc', name: '@werden-science/dsh-calc' }])
    expect(rows[0]?.name?.startsWith('.')).toBe(false)
  })

  it('keeps science assembling the same werden-calc row', () => {
    const scienceManifest = JSON.parse(
      readFileSync(new URL('../../../bundle/science/package.json', import.meta.url), 'utf8'),
    ) as { dependencies?: Record<string, string> }
    const rows = insertRows(new URL('../../../bundle/science/cordis.patch.yml', import.meta.url))
    const calc = rows.find(row => row.id === 'werden-calc')
    expect(scienceManifest.dependencies?.['@werden-science/dsh-calc']).toBe('workspace:*')
    expect(calc).toEqual({ id: 'werden-calc', name: '@werden-science/dsh-calc' })
    expect(calc?.disabled).not.toBe(true)
  })
})
