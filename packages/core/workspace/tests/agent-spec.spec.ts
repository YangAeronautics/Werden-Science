import { expect, it } from 'vitest'
import { BUILTIN_PRESET_IDS, BUILTIN_ROLE_SUMMARIES, builtinPersona, isBuiltinSubagentPreset, type BuiltinPresetId } from '@werden-science/dsh-contracts'
import { builtinSpecs, renderAgentMarkdown, validateAgentSpec } from '../src/agent-spec.ts'

it('seeds all built-in contract personas with proper subagent mode and domain plugin bindings', () => {
  expect(builtinSpecs.map(spec => spec.id)).toEqual(BUILTIN_PRESET_IDS)
  expect(builtinSpecs).toHaveLength(13)
  for (const [i, id] of BUILTIN_PRESET_IDS.entries()) {
    expect(validateAgentSpec(builtinSpecs[i]!)).toMatchObject({
      id,
      baseBuiltinId: id,
      kind: 'builtin',
      mode: isBuiltinSubagentPreset(id) ? 'subagent' : 'all',
      systemPrompt: builtinPersona(id),
      runtime: 'dsh-native',
      skills: [],
      permissions: { write_werden_dir: 'deny' },
    })
  }
})

it('describes every built-in role by what it delivers, not a generic label', () => {
  for (const spec of builtinSpecs) expect(spec.role.length).toBeGreaterThan(4)
  expect(builtinSpecs.find(spec => spec.id === 'werden-supervisor')?.role).toContain('跨领域调度')
  expect(builtinSpecs.find(spec => spec.id === 'werden-literature')?.role).toContain('出处审计')
})

it('round-trips optional runtime and package metadata through the whitelist', () => {
  const input = {
    ...builtinSpecs[0]!, id: 'worker', kind: 'external' as const, runtime: 'codex' as const,
    hierarchy: { parentAgentId: 'werden-math' },
    runtimeConfig: { isolation: 'isolated-dir' as const, reasoningEffort: 'high' as const, turnTimeoutMs: 300_000, keepOpen: false, unknown: 'omit' },
    packageMeta: { version: '1.2.3', tags: ['math', 'math'], unused: 'omit' },
  }
  const spec = validateAgentSpec(input)
  expect(spec).toMatchObject({ mode: 'subagent', visibility: 'roster-only' })
  expect(spec.runtimeConfig).toEqual({ isolation: 'isolated-dir', reasoningEffort: 'high', turnTimeoutMs: 300_000, keepOpen: false })
  expect(spec.packageMeta).toEqual({ version: '1.2.3', tags: ['math'] })
  expect(() => validateAgentSpec({ ...input, runtimeConfig: { ...input.runtimeConfig, turnTimeoutMs: 1_800_001 } }))
    .toThrow(expect.objectContaining({ code: 'INVALID_AGENT_SPEC' }))
})

it('rejects unsafe member filenames and attempts to weaken control-directory permissions', () => {
  const base = builtinSpecs[0]!
  for (const id of ['../x', 'aux', 'a:b', 'two.', 'a/b', 'con', 'COM1']) {
    expect(() => validateAgentSpec({...base, kind:'custom', id})).toThrow(expect.objectContaining({code:'INVALID_AGENT_SPEC'}))
  }
  expect(() => validateAgentSpec({...base, permissions:{...base.permissions, overrides:{write_werden_dir:'allow'}}})).toThrow(expect.objectContaining({code:'INVALID_AGENT_SPEC'}))
})

it('normalizes capability IDs and preserves Markdown indentation and multiline metadata safely', () => {
  const base = builtinSpecs[0]!
  const spec = validateAgentSpec({...base, name:'Test\n---\nline', skills:['local','local'],systemPrompt:'    code\n\n---\nend'})
  expect(spec.skills).toEqual(['local'])
  const md = renderAgentMarkdown({...spec, revision:2, updatedAt:'2026-01-01T00:00:00Z', archived:false, isModified:true})
  expect(md).toContain('name: "Test\\n---\\nline"\n')
  expect(md.endsWith(`\n\n${spec.systemPrompt}\n`)).toBe(true)
})

it('describes every built-in role with a distinct outcome and covers the routing map', () => {
  const roles = builtinSpecs.map(spec => spec.role)
  expect(new Set(roles).size).toBe(BUILTIN_PRESET_IDS.length)
  for (const spec of builtinSpecs) {
    expect(spec.role.trim()).not.toBe('')
    const summary = BUILTIN_ROLE_SUMMARIES[spec.id as BuiltinPresetId]
    expect(summary).toBeDefined()
    expect(summary!.standalone).toBe(spec.mode !== 'subagent')
    expect(summary!.produces.every(kind => typeof kind === 'string' && kind.length > 0)).toBe(true)
  }
})
