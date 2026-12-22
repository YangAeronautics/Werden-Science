import { describe, expect, it } from 'vitest'
import { AGENT_PACKAGE_SCHEMA } from '@werden-science/dsh-contracts'
import { previewAgentPackage, validateAgentPackageManifest } from '../src/agent-package.ts'

const agent = {
  id: 'custom-reviewer', name: '审稿分身', role: '核对证据', kind: 'custom', runtime: 'dsh-native', mode: 'primary',
  model: 'auto', tone: 2, skills: ['user-review'], plugins: [], mcpServers: [],
  permissions: { default: 'restrict', write_werden_dir: 'deny', mcp: 'restrict', overrides: {} },
  systemPrompt: '逐项核对证据并输出审查意见。',
} as const

const manifest = {
  schemaVersion: AGENT_PACKAGE_SCHEMA, id: 'community/example/custom-reviewer', kind: 'agent', name: '审稿分身', version: '1.0.0',
  publisher: { id: 'example', displayName: 'Example' }, license: 'MIT', description: '证据审查', entryAgentId: agent.id,
  artifacts: [], compatibility: { runtimes: ['dsh-native'] }, dependencies: { skills: ['user-review'], plugins: [], mcp: [] },
  permissions: { dataScopes: ['werden-session'], write: 'restrict', network: 'none', subprocess: false, credentials: [] },
  provenance: { source: 'local' as const },
}

describe('agent package v1', () => {
  it('validates a versioned community manifest and previews a clean package', () => {
    expect(validateAgentPackageManifest(manifest)).toMatchObject({ schemaVersion: AGENT_PACKAGE_SCHEMA, id: 'community/example/custom-reviewer' })
    const preview = previewAgentPackage({ manifest, agents: [agent], skills: [{ id: 'user-review', content: '# 审查\n只读。' }] })
    expect(preview.canConfirm).toBe(true)
    expect(preview.findings).toEqual([])
    expect(preview.manifest.artifacts).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'agents/custom-reviewer.json' }),
      expect.objectContaining({ path: 'skills/user-review/SKILL.md' }),
    ]))
  })

  it('blocks secrets and private paths before import confirmation', () => {
    const preview = previewAgentPackage({
      manifest,
      agents: [{ ...agent, systemPrompt: 'token=sk-test-12345678901234567890 C:\\Home\\alice\\private' }],
      skills: [{ id: 'user-review', content: 'Bearer abcdefghijklmnop' }],
    })
    expect(preview.canConfirm).toBe(false)
    expect(preview.findings.map(item => item.code)).toEqual(expect.arrayContaining(['SECRET_FOUND', 'PRIVATE_PATH_FOUND']))
  })

  it('requires specialist capabilities inherited from a template to be declared', () => {
    const template = { ...agent, baseBuiltinId: 'werden-literature' }
    expect(() => previewAgentPackage({ manifest, agents: [template] })).toThrow('继承模板')
    const plugins = [template.baseBuiltinId]
    const declared = { ...manifest, dependencies: { ...manifest.dependencies, plugins } }
    expect(previewAgentPackage({ manifest: declared, agents: [{ ...template, plugins }] }).canConfirm).toBe(true)
  })

  it('rejects malformed ids and versions', () => {
    expect(() => validateAgentPackageManifest({ ...manifest, id: 'bad' })).toThrow('INVALID_AGENT_PACKAGE_MANIFEST')
    expect(() => validateAgentPackageManifest({ ...manifest, version: 'v1' })).toThrow('INVALID_AGENT_PACKAGE_MANIFEST')
  })
})
