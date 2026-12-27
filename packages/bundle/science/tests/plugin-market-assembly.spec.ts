import { readFileSync } from 'node:fs'
import { DEFAULT_SCHEMA, Type, load } from 'js-yaml'
import { expect, it } from 'vitest'

const schema = DEFAULT_SCHEMA.extend([
  new Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: text => text }),
])

type PatchRow = { id: string; name?: string; disabled?: boolean }

function insertRows(): PatchRow[] {
  const parsed = load(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8'), { schema }) as Array<{ insert?: PatchRow[] }>
  return parsed.flatMap(operation => operation.insert ?? [])
}

it('assembles the plugin-market orchestrator beside the existing werden-calc row', () => {
  const rows = insertRows()
  expect(rows.find(row => row.id === 'werden-plugin-market')).toEqual({
    id: 'werden-plugin-market',
    name: '@werden-science/dsh-plugin-market',
  })
  expect(rows.find(row => row.id === 'werden-calc')).toEqual({
    id: 'werden-calc',
    name: '@werden-science/dsh-calc',
  })
  const scienceManifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    dependencies?: Record<string, string>
  }
  expect(scienceManifest.dependencies?.['@werden-science/dsh-plugin-market']).toBe('workspace:*')
  expect(scienceManifest.dependencies?.['@werden-science/dsh-calc']).toBe('workspace:*')
})
