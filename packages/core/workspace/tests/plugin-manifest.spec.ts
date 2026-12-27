import { describe, expect, it } from 'vitest'
import { previewPluginManifest } from '../src/plugin-manifest.ts'

const plugin = {
  schemaVersion: 'werden-plugin.v1', id: 'community/lab/exporter', name: 'Exporter', version: '1.0.0',
  publisher: { id: 'lab', displayName: 'Lab' }, license: 'MIT', description: 'Export plugin metadata',
  compatibility: { dsh: '>=0.2.2-rc.5 <0.3.0-0' },
  source: { type: 'npm', package: '@lab/exporter', url: 'https://www.npmjs.com/package/@lab/exporter' },
  permissions: { network: 'none', subprocess: false, credentials: [] }, provenance: { source: 'local' },
}
const pluginV2 = {
  ...plugin,
  schemaVersion: 'werden-plugin.v2',
  id: 'community/lab/calc',
  name: 'Calc',
  description: 'Pinned calculator bundle',
  source: { type: 'npm', package: '@lab/calc', url: 'https://www.npmjs.com/package/@lab/calc' },
  runtime: 'dsh-bundle',
  install: { packageName: '@lab/calc', spec: '@lab/calc@1.0.0' },
  tools: ['calc_eval', 'calc_convert', 'calc_date'],
  setup: { credentials: [] },
}
const pluginV2Git = {
  ...pluginV2,
  source: { type: 'github', repository: 'lab/calc', url: 'https://github.com/lab/calc' },
  install: { packageName: '@lab/calc', spec: 'github:lab/calc#0123456789abcdef0123456789abcdef01234567' },
}

describe('plugin manifest v1', () => {
  it('validates metadata-only plugin manifests with a canonical submission path', () => {
    const preview = previewPluginManifest(JSON.stringify(plugin))
    expect(preview).toMatchObject({ canConfirm: true, canInstall: false, path: 'packages/lab/exporter/1.0.0/plugin.werden-plugin.json' })
    expect(preview.content).toBe(JSON.stringify(plugin, null, 2))
  })
  it('rejects secrets, private paths, unsafe URLs and malformed fields', () => {
    expect(previewPluginManifest(JSON.stringify({ ...plugin, description: 'sk-test-12345678901234567890' })).canConfirm).toBe(false)
    expect(() => previewPluginManifest(JSON.stringify({ ...plugin, source: { ...plugin.source, url: 'http://example.com' } }))).toThrow('HTTPS')
    expect(() => previewPluginManifest(JSON.stringify({ ...plugin, permissions: { network: 'none', subprocess: false, credentials: ['x'], extra: true } }))).toThrow('字段')
  })
  it('keeps v1 readable but not one-click installable', () => {
    const preview = previewPluginManifest(JSON.stringify(plugin))
    expect(preview.canConfirm).toBe(true)
    expect(preview.canInstall).toBe(false)
    expect(preview.manifest.schemaVersion).toBe('werden-plugin.v1')
  })
})

describe('plugin manifest v2', () => {
  it('accepts a pinned dsh-bundle manifest and marks it installable', () => {
    const preview = previewPluginManifest(JSON.stringify(pluginV2))
    expect(preview).toMatchObject({
      canConfirm: true, canInstall: true, path: 'packages/lab/calc/1.0.0/plugin.werden-plugin.json',
      manifest: { schemaVersion: 'werden-plugin.v2', runtime: 'dsh-bundle', install: pluginV2.install, tools: pluginV2.tools },
    })
    expect(preview.content).toBe(JSON.stringify(pluginV2, null, 2))
    expect(previewPluginManifest(JSON.stringify(pluginV2Git)).canInstall).toBe(true)
    expect(previewPluginManifest(JSON.stringify({
      ...pluginV2Git,
      install: { packageName: '@lab/calc', spec: 'git+https://github.com/lab/calc.git#0123456789abcdef0123456789abcdef01234567' },
    })).canInstall).toBe(true)
  })
  it('rejects a missing pin, tag, branch or range spec', () => {
    expect(() => previewPluginManifest(JSON.stringify({ ...pluginV2, install: { packageName: '@lab/calc', spec: '@lab/calc@^1.0.0' } }))).toThrow('精确版本')
    expect(() => previewPluginManifest(JSON.stringify({ ...pluginV2, install: { packageName: '@lab/calc', spec: '@lab/calc' } }))).toThrow('精确版本')
    expect(() => previewPluginManifest(JSON.stringify({ ...pluginV2Git, install: { packageName: '@lab/calc', spec: 'github:lab/calc' } }))).toThrow('commit')
    expect(() => previewPluginManifest(JSON.stringify({ ...pluginV2Git, install: { packageName: '@lab/calc', spec: 'github:lab/calc#main' } }))).toThrow('commit')
    expect(() => previewPluginManifest(JSON.stringify({ ...pluginV2Git, install: { packageName: '@lab/calc', spec: 'github:lab/calc#v1.0.0' } }))).toThrow('commit')
  })
  it('rejects git specs that leave the declared repository or use a plain HTTPS tarball', () => {
    expect(() => previewPluginManifest(JSON.stringify({
      ...pluginV2Git,
      install: { packageName: '@lab/calc', spec: 'github:other/calc#0123456789abcdef0123456789abcdef01234567' },
    }))).toThrow('来源仓库')
    expect(() => previewPluginManifest(JSON.stringify({
      ...pluginV2Git,
      install: { packageName: '@lab/calc', spec: 'git+https://github.com/other/calc.git#0123456789abcdef0123456789abcdef01234567' },
    }))).toThrow('来源仓库')
    expect(() => previewPluginManifest(JSON.stringify({
      ...pluginV2Git,
      install: { packageName: '@lab/calc', spec: 'https://github.com/lab/calc/archive/0123456789abcdef0123456789abcdef01234567.tar.gz#0123456789abcdef0123456789abcdef01234567' },
    }))).toThrow('来源仓库')
  })
  it('rejects embedded secrets, private paths and executable scripts', () => {
    expect(previewPluginManifest(JSON.stringify({ ...pluginV2, description: 'sk-test-12345678901234567890' })).canInstall).toBe(false)
    expect(previewPluginManifest(JSON.stringify({ ...pluginV2, description: 'Load C:\\Users\\lab\\secret' })).canConfirm).toBe(false)
    expect(previewPluginManifest(JSON.stringify({ ...pluginV2, description: '#!/bin/sh' })).findings.map(row => row.code)).toContain('EXECUTABLE_CONTENT')
  })
  it('rejects unsupported schema versions and non-empty phase-1 credentials', () => {
    expect(() => previewPluginManifest(JSON.stringify({ ...pluginV2, schemaVersion: 'werden-plugin.v3' }))).toThrow('版本')
    expect(() => previewPluginManifest(JSON.stringify({ ...pluginV2, setup: { credentials: ['API_KEY'] } }))).toThrow('密钥')
    expect(() => previewPluginManifest(JSON.stringify({ ...pluginV2, runtime: 'mcp' }))).toThrow('dsh-bundle')
  })
  it('rejects an install package name that does not match the declared npm source', () => {
    expect(() => previewPluginManifest(JSON.stringify({
      ...pluginV2,
      install: { packageName: '@other/calc', spec: '@other/calc@1.0.0' },
    }))).toThrow('来源一致')
  })
})
