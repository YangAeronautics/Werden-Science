import { readFileSync } from 'node:fs'
import { load, DEFAULT_SCHEMA, Type } from 'js-yaml'
import { BUILTIN_PRESET_IDS, INTAKE_PRESET, builtinPersona, type BuiltinPresetId } from '@werden-science/dsh-contracts'
import { renderPatch } from '../generate-patch.ts'
import { expect, it } from 'vitest'

type Row = { id: string; name: string; disabled?: string; isolate?: Record<string, boolean>; config?: Record<string, any> }
const schema = DEFAULT_SCHEMA.extend([new Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: text => text })])
const rows = (load(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8'), { schema }) as {insert: Row[]}[]).flatMap(op => op.insert)
const presets = rows.filter(r => r.name === '@deepseek-ai/dsh-agent-preset').map(r => r.config!)

const SHARED_CORE = ['acceptance-checks', 'evidence-discipline', 'research-methodology']

it('declares only Werden native presets, leaving the ordinary DSH profile untouched', () => {
  expect(presets.map(c => c.id)).toEqual([...BUILTIN_PRESET_IDS, INTAKE_PRESET])
  expect(rows.find(row => row.id === 'werden-topic-sources')).toEqual({ id: 'werden-topic-sources', name: '@werden-science/dsh-topic-sources' })
  expect(new Set(rows.map(r => r.id)).size).toBe(rows.length)
  expect(rows.filter(r => r.name.startsWith('@deepseek-ai/dsh-tool-'))).toEqual([])
  expect(rows.map(r => r.name)).toEqual(expect.arrayContaining(['@werden-science/dsh-bridge', '@werden-science/dsh-agents', '@werden-science/dsh-math', '@werden-science/dsh-figure-studio', '@werden-science/dsh-scansci', '@werden-science/dsh-ideation', '@werden-science/dsh-experiment', '@werden-science/dsh-manuscript']))
})
it('ships the generated patch and pins canonical persona bytes in every preset', () => {
  const disk = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
  expect(disk).toEqual(renderPatch())
  expect(presets.map(c => c.order)).toEqual([40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53])
  for (const c of presets) {
    const id = c.id as BuiltinPresetId
    const plugins = c.plugins as Row[]
    const get = (name: string) => plugins.find(p => p.name === name)?.config
    expect(new Set(plugins.map(p => p.id)).size).toBe(plugins.length)
    expect(get('@deepseek-ai/dsh-persona')).toEqual({prefix: builtinPersona(id)})
    const prompt = builtinPersona(id)
    // Budget raised from 2600 after #139 added mandatory institutional full-text guidance to
    // werden-literature (canonical length 2671; next longest preset is 2595). Still caps prompt bloat.
    expect(prompt.length).toBeLessThan(2800)
    expect(prompt).not.toContain('{{')
    if (id === INTAKE_PRESET) {
      expect(plugins.map(plugin => plugin.name)).toEqual(['@deepseek-ai/dsh-persona'])
      continue
    }
    expect(get('@deepseek-ai/dsh-tool-todo')).toEqual({allowParallelInProgress: true})
    expect(prompt).toContain('todo_write')
    expect(prompt).toContain('objectId')
    expect(prompt).toContain('research-methodology')
    if (id !== 'werden-supervisor') expect(prompt).toContain('动态全量更新')
    else expect(prompt).toContain('不让用户手动冻结或修复')
    if (id === 'werden-literature') expect(prompt).toMatch(/werden_evidence_audit.*werden_survey_report_write/)
    const reviewer = ['werden-ideation-referee', 'werden-audit-referee', 'werden-math-referee'].includes(id)
    const rawWrite = id !== 'werden-supervisor' && !reviewer

    const expectedBinding: Record<string, { groups: string[]; skills?: string[] }> = {
      'werden-supervisor': {
        groups: ['supervisor', 'literature', 'shared'],
        skills: ['delegation', 'project-manager', 'research-playbook', 'paper-whale', ...SHARED_CORE],
      },
      'werden-experiment': { groups: ['experiment', 'disciplines', 'shared'] },
      'werden-manuscript': {
        groups: ['manuscript', 'literature', 'shared'],
        skills: ['paper-story-and-venue', 'paper-drafting', 'academic-polish', 'rebuttal-strategy', 'citations', ...SHARED_CORE],
      },
      'werden-math': { groups: ['shared'] },
      'werden-math-explorer': { groups: ['shared'] },
      'werden-math-referee': { groups: ['shared'] },
      'werden-ideation-referee': { groups: ['audit', 'shared'], skills: ['idea-referee', ...SHARED_CORE] },
      'werden-audit-referee': { groups: ['audit', 'shared'], skills: ['paper-and-eval-check', 'pre-submission-review', ...SHARED_CORE] },
    }
    const binding = expectedBinding[id] ?? { groups: [id.slice(7), 'shared'] }
    expect(get('@werden-science/dsh-skills')).toEqual({
      providerName: `${id}-skills`,
      groups: binding.groups,
      ...(binding.skills ? {skills: binding.skills} : {}),
    })
    expect(get('@deepseek-ai/dsh-tool-fs')).toEqual({ read: true, readImage: true, write: rawWrite, edit: rawWrite, applyPatch: false })
    expect(plugins.some(p => p.name === '@deepseek-ai/dsh-skill-filesystem')).toBe(false)
    expect(plugins.some(p => p.name === '@deepseek-ai/dsh-tool-skill')).toBe(true)
    expect(plugins.some(p => p.name === '@deepseek-ai/dsh-tool-present')).toBe(id !== 'werden-supervisor')
    expect(plugins.some(p => p.name === '@deepseek-ai/dsh-tool-subagent')).toBe(false)
    expect(plugins.some(p => p.name === '@deepseek-ai/dsh-skill-office')).toBe(['werden-manuscript', 'werden-patent', 'werden-presentation'].includes(id))
  }
})
it('exposes web search to every preset and user questions only to direct or review-facing roles', () => {
  const withPlugin = (id: string) => presets.filter(c => (c.plugins as Row[]).some(p => p.id === id)).map(c => c.id)
  expect(withPlugin('tool-web')).toEqual([...BUILTIN_PRESET_IDS])
  expect(withPlugin('tool-ask-user')).toEqual([
    'werden-supervisor', 'werden-math', 'werden-ideation', 'werden-figures', 'werden-presentation',
    'werden-math-explorer', 'werden-math-referee', 'werden-audit-referee',
  ])
})
it('keeps supervisor shell-free and supplies literature primitives without unmanaged subagents', () => {
  const plugins = (id: string): Row[] => presets.find(c => c.id === id)!.plugins
  expect(plugins('werden-supervisor').find(r => r.name === 'cordis:group')).toBeUndefined()
  expect(plugins('werden-supervisor').find(r => r.id === 'tool-jobs')!.config).toEqual({waitTimeoutMs: 5000, maxWaitTimeoutMs: 5000})
  expect(plugins('werden-supervisor').find(r => r.id === 'tool-todo')!.config).toEqual({allowParallelInProgress: true})
  expect(plugins('werden-supervisor').map(r => r.id)).toContain('tool-web')
  expect(plugins('werden-experiment').find(r => r.id === 'tool-todo')!.config).toEqual({allowParallelInProgress: true})
  expect(plugins('werden-literature').map(r => r.id)).toEqual(expect.arrayContaining(['tool-fs', 'tool-fs-search', 'tool-skill', 'tool-web', 'tool-jobs']))
  expect(plugins('werden-literature').map(r => r.id)).not.toContain('tool-subagent')
})
