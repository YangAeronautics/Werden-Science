import { describe, expect, it } from 'vitest'
import { previewPluginManifest } from '../src/plugin-manifest.ts'

const plugin = {
  schemaVersion: 'werden-plugin.v1', id: 'community/lab/exporter', name: 'Exporter', version: '1.0.0',
  publisher: { id: 'lab', displayName: 'Lab' }, license: 'MIT', description: 'Export plugin metadata',
  compatibility: { dsh: '>=0.2.2-rc.5 <0.3.0-0' },
  source: { type: 'npm', package: '@lab/exporter', url: 'https://www.npmjs.com/package/@lab/exporter' },
  permissions: { network: 'none', subprocess: false, credentials: [] }, provenance: { source: 'local' },
}

describe('plugin manifest v1', () => {
  it('validates metadata-only plugin manifests with a canonical submission path', () => {
    const preview = previewPluginManifest(JSON.stringify(plugin))
    expect(preview).toMatchObject({ canConfirm: true, path: 'packages/lab/exporter/1.0.0/plugin.werden-plugin.json' })
    expect(preview.content).toBe(JSON.stringify(plugin, null, 2))
  })
  it('rejects secrets, private paths, unsafe URLs and malformed fields', () => {
    expect(previewPluginManifest(JSON.stringify({ ...plugin, description: 'sk-test-12345678901234567890' })).canConfirm).toBe(false)
    expect(() => previewPluginManifest(JSON.stringify({ ...plugin, source: { ...plugin.source, url: 'http://example.com' } }))).toThrow('HTTPS')
    expect(() => previewPluginManifest(JSON.stringify({ ...plugin, permissions: { network: 'none', subprocess: false, credentials: ['x'], extra: true } }))).toThrow('字段')
  })
})
