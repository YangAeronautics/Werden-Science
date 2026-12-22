import { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { BUILTIN_PRESET_IDS, type AgentRevision } from '@werden-science/dsh-contracts'
import * as workspace from '@werden-science/dsh-workspace'
import { Orchestrator } from '../src/orchestrator.ts'
import { decorate, describeTeamMember, isReadOnlyTool, revisionPolicy } from '../src/decorate.ts'
import { builtinSpecs } from '../../workspace/src/agent-spec.ts'
import { sharedReadNames } from '../src/role-tools.ts'

const def = (name: string) => defineTool({ name, description: name, parameters: {}, output: { schema: { type: 'null' }, render: () => [] }, async execute() { return null } })

function harness() {
  const tools = new Set<string>()
  const contexts = new Map<string, () => string>()
  const ctx = {
    on: () => () => {},
    get: () => undefined,
    tools: {
      register: (tool: { name: string }) => { tools.add(tool.name); return () => tools.delete(tool.name) },
      guard: () => () => {},
      get: (name: string) => tools.has(name),
    },
    skills: { register: () => () => {} },
    systemPrompt: {
      section: () => () => {},
      context: (entry: { name: string; text: string | (() => string) }) => {
        contexts.set(entry.name, typeof entry.text === 'function' ? entry.text : () => entry.text)
        return () => contexts.delete(entry.name)
      },
    },
  }
  return { agent: { id: '', ctx }, tools, contexts }
}

it('gives all thirteen built-ins the shared reads through decorate and withdraws them with the literature plugin', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'werden-shared-all-')), ctx = new Context()
  const fiber = ctx.plugin(workspace, { dataRoot }); await fiber.await()
  const ws = ctx.werdenWorkspace
  const service = new Orchestrator(ws, { async create(x) { return x }, async admit() { return 'absent' }, async prompt() {}, cancel() {} })
  const releases: Array<() => void> = []
  try {
    ws.upsertTopic({ id: 't', title: 'Study', slug: 'study', phase: 'surveying', updatedAt: 1 })
    for (const id of ['werden-literature', 'werden-math', 'werden-math-explorer', 'werden-math-referee'] as const) {
      releases.push(service.registerSpecialistDomain({
        presetId: id, nodeKind: 'idea', promptSection: '', skills: [],
        tools: id === 'werden-literature' ? [def('werden_paper_import')] : [],
      }))
    }
    const bind = (id: string, parentSessionId?: string) => {
      const revision = ws.agents.get(id)!.revision
      ws.bindSession({ sessionId: id, topicId: 't', presetId: id, agentRevision: revision, title: id, ...(parentSessionId ? { parentSessionId } : {}) })
    }
    for (const id of ['werden-supervisor', 'werden-literature', 'werden-math', 'werden-ideation', 'werden-experiment', 'werden-figures', 'werden-manuscript', 'werden-patent', 'werden-presentation']) bind(id)
    bind('werden-math-explorer', 'werden-math'); bind('werden-math-referee', 'werden-math')
    bind('werden-ideation-referee', 'werden-ideation'); bind('werden-audit-referee', 'werden-experiment')
    const sessions = new Map(BUILTIN_PRESET_IDS.map(id => [id, harness()]))
    for (const [id, session] of sessions) session.agent.id = id
    let disposeDecoration!: () => void
    const host = {
      get: (key: string) => key === 'agents' ? { list: () => [...sessions.values()].map(session => session.agent) } : undefined,
      on: () => {}, effect: (init: () => typeof disposeDecoration) => { disposeDecoration = init() },
    }
    const share = service.registerSharedReadTools([...sharedReadNames].map(def))
    decorate(host as unknown as Context, service as unknown as Orchestrator)
    for (const id of BUILTIN_PRESET_IDS) {
      const names = [...sessions.get(id)!.tools].filter(name => sharedReadNames.has(name))
      expect(names.sort(), id).toEqual([...sharedReadNames].sort())
      expect(service.domainFor(ws.agents.get(id)!).toolOwners!.get('werden_library_search')).toEqual(['werden-literature'])
    }
    const supervisor = sessions.get('werden-supervisor')!
    const roster = supervisor.contexts.get('werden:session-context')!()
    expect(roster).toContain('- werden-literature（文献情报分身）：')
    expect(roster).toContain('产出 survey')
    expect(roster).toContain('werden-math（数学研究分身')
    expect(roster).toContain('带域内子分身')
    expect(roster).not.toContain('werden-math-explorer（')
    const sharedPrompt = supervisor.contexts.get('werden:shared-reads')!({ scope: {} })
    expect(sharedPrompt).toContain('werden_library_search')
    expect(sharedPrompt).toContain('werden_material_search')
    expect(sharedPrompt).toContain('werden_text_recall')
    expect(sharedPrompt).toContain('werden_experiment_list')
    expect(sharedPrompt).toContain('严禁照抄原句')
    expect(describeTeamMember({ id: 'claude-code', name: '外部成员', role: '跨仓库改码', runtime: 'claude-code' })).toContain('底座 claude-code')
    expect(describeTeamMember({ id: 'claude-code', name: '外部成员', role: '跨仓库改码', runtime: 'claude-code' })).toContain('经 delegate_agent 委派，需工作台审批')

    const restricted = { ...ws.agents.get('werden-literature')!, permissions: { ...ws.agents.get('werden-literature')!.permissions, overrides: { 'werden-literature': 'restrict' as const } } }
    const owners = service.domainFor(ws.agents.get('werden-literature')!).toolOwners
    expect(revisionPolicy(restricted, 'werden_library_search', {}, owners)).toBe('restrict')
    expect(isReadOnlyTool('werden_library_search')).toBe(true)
    expect(revisionPolicy(restricted, 'werden_paper_import', {}, owners)).toBe('restrict')
    expect(isReadOnlyTool('werden_paper_import')).toBe(false)

    share()
    for (const id of BUILTIN_PRESET_IDS) {
      expect([...sessions.get(id)!.tools].filter(name => sharedReadNames.has(name)), id).toEqual([])
    }
    expect(service.domainFor(ws.agents.get('werden-supervisor')!).tools).toEqual([])
    expect(sessions.get('werden-supervisor')!.contexts.get('werden:shared-reads')!({ scope: {} })).toBe('')
    disposeDecoration()
    for (const session of sessions.values()) expect(session.tools.size).toBe(0)
  } finally {
    for (const release of releases.reverse()) release()
    await service.dispose(); await fiber.dispose(); await ctx.fiber.dispose(); rmSync(dataRoot, { recursive: true, force: true })
  }
})

it('keeps reviewer and producer policy distinct when a capability is restricted', () => {
  const spec = (id: string): AgentRevision => ({ ...builtinSpecs.find(row => row.id === id)!, revision: 1, updatedAt: '', archived: false, isModified: false })
  const owners = new Map<string, readonly string[]>([['werden_library_search', ['werden-literature']], ['werden_paper_import', ['werden-literature']]])
  const reviewer = spec('werden-audit-referee'), producer = spec('werden-ideation')
  expect(revisionPolicy(reviewer, 'werden_library_search', {}, owners)).toBe('allow')
  expect(revisionPolicy(reviewer, 'werden_paper_search_external', {}, owners)).toBe('allow')
  expect(revisionPolicy(reviewer, 'read', {}, owners)).toBe('allow')
  expect(revisionPolicy(reviewer, 'web_search', {}, owners)).toBe('ask')
  expect(revisionPolicy(reviewer, 'werden_audit_submit_report', {}, owners)).toBe('allow')
  expect(revisionPolicy(producer, 'web_search', {}, owners)).toBe('allow')
  expect(revisionPolicy(producer, 'werden_idea_referee_submit', {}, owners)).toBe('deny')
})
