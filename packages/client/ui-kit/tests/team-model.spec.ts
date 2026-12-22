import { describe, expect, it } from 'vitest'
import { BUILTIN_PRESET_IDS } from '../../../core/contracts/src/index.ts'
import { builtinPersona, WERDEN_TEAM_ETHOS } from '../../../core/contracts/src/personas.ts'
import {
  applyDraft,
  implicitDomainPluginIds,
  mapInventoryStatus,
  newMember,
  projectMember,
  rejoinTeamEthos,
  splitTeamEthos,
  type Member,
  type Run,
} from '../src/client/team-model.ts'

const member: Member = {
  id: 'werden-literature', name: '文献情报', role: '文献检索与出处审计', runtime: 'dsh-native', kind: 'builtin',
  revision: 3, skills: ['werden-evidence-check'], plugins: ['werden-literature'], mcpServers: ['arxiv-mcp'],
  tone: 9, systemPrompt: '核查出处', isModified: true, mode: 'all', model: 'auto',
  permissions: { default: 'allow', mcp: 'ask', write_werden_dir: 'deny', overrides: { 'arxiv-mcp': 'deny', bash: 'allow' } },
}
const run = (patch: Partial<Run>): Run => ({ runId: 'r', agentId: 'werden-literature', sessionId: 's', startedAt: '2026-12-06T00:00:00Z', summary: '', status: 'running', tokensIn: null, tokensOut: null, ...patch })

describe('team members project into the hub roster', () => {
  it('reads live status from the newest runs and keeps usage unknown until both counters exist', () => {
    expect(projectMember(member, []).status).toBe('idle')
    expect(projectMember(member, [run({ status: 'running' })]).status).toBe('running')
    expect(projectMember(member, [run({ status: 'running' }), run({ runId: 'r2', status: 'waiting_approval' })]).status).toBe('waiting_approval')
    expect(projectMember(member, [run({ status: 'interrupted' })]).status).toBe('error')
    expect(projectMember(member, [run({})]).stats).toBeUndefined()
    expect(projectMember(member, [run({ tokensIn: 5, tokensOut: 7 })]).stats).toEqual({ tasks: 1, tokens: 12 })
  })

  it('keeps a domain child attached to its roster parent', () => {
    expect(projectMember(member, []).parentId).toBeUndefined()
    expect(projectMember({
      ...member,
      id: 'werden-math-explorer',
      hierarchy: { parentAgentId: 'werden-math' },
    }, []).parentId).toBe('werden-math')
  })

  it('clamps tone and maps a denied capability to restrict without inventing a permission', () => {
    const projected = projectMember(member, [])
    expect(projected.tone).toBe(5)
    expect(projected.permissions).toEqual({ 'werden-literature': 'allow', 'arxiv-mcp': 'restrict' })
  })

  it('moves a newly mounted MCP server into its own list and never re-enables a denied override', () => {
    const updated = applyDraft(member, { plugins: ['werden-literature', 'arxiv-mcp', 'local-rag'], permissions: { 'arxiv-mcp': 'allow', 'local-rag': 'ask', 'werden-literature': 'restrict' } }, [
      { id: 'local-rag', name: 'local-rag', kind: 'mcp', status: 'ready', description: '' },
    ])
    expect(updated.plugins).toEqual(['werden-literature'])
    expect(updated.mcpServers).toEqual(['arxiv-mcp', 'local-rag'])
    expect(updated.permissions.overrides['arxiv-mcp']).toBe('deny')
    expect(updated.permissions.overrides['local-rag']).toBe('ask')
    expect(updated.permissions.overrides['werden-literature']).toBe('restrict')
  })

  it('creates a custom member that always denies writes to the control directory and honors initial prompt', () => {
    const created = newMember({ name: '气动助手', role: '复核气动结论', runtime: 'codex' })
    expect(created.id).toMatch(/^werden-[0-9a-f-]{36}$/)
    expect(created).toMatchObject({ kind: 'custom', runtime: 'codex', tone: 1 })
    expect(created.permissions.write_werden_dir).toBe('deny')
    expect(created.systemPrompt).toBe('复核气动结论')

    const withPrompt = newMember({
      name: '数学推理助手',
      role: '形式化证明与推导',
      runtime: 'dsh-native',
      prompt: '严格检查每一步推导的假设与边界条件。',
    })
    expect(withPrompt.systemPrompt).toBe('严格检查每一步推导的假设与边界条件。')

    const blankDossier = newMember({
      name: '新智能体',
      role: '点击填写一句话职责',
      runtime: 'dsh-native',
      prompt: '',
    })
    expect(blankDossier.systemPrompt).toBe('')
  })

  it('preserves the legacy shared rules on edit and leaves incomplete custom prompts intact', () => {
    const heading = '# 我们的身份与共同准则'
    const tail = '只有当前可见的工具与技能才可调用；缺少所需能力时说明未完成的检查，不猜测工具名称，不用其他通道绕过权限。'
    const shared = [heading, '共同守则', tail].join('\n')
    const original = shared + '\n\n## 工作方式'
    const { prefix, body } = splitTeamEthos(original)
    expect(prefix).toBe(shared)
    expect(body).toBe('## 工作方式')
    expect(rejoinTeamEthos(prefix, body)).toBe(original)
    const custom = heading + '\n私人草稿'
    expect(splitTeamEthos(custom)).toEqual({ prefix: '', body: custom })
  })

  it('strips and rejoins WERDEN_TEAM_ETHOS losslessly across all 13 built-in personas and keeps the team section', () => {
    for (const id of BUILTIN_PRESET_IDS) {
      const full = builtinPersona(id)
      const { prefix, body } = splitTeamEthos(full)
      expect(prefix).toBe(WERDEN_TEAM_ETHOS)
      expect(body.startsWith('## 角色定位：')).toBe(true)
      expect(body).not.toContain('# 全局设定：身份、科研规范与协作章法')
      expect(rejoinTeamEthos(prefix, body)).toBe(full)
    }
    const supervisor = splitTeamEthos(builtinPersona('werden-supervisor'))
    expect(supervisor.prefix).toContain('## 3. 多智能体协作宪法')
    expect(supervisor.prefix.endsWith('`werden_report_to_supervisor` 回报。')).toBe(true)
    expect(splitTeamEthos('自定义提示词正文')).toEqual({ prefix: '', body: '自定义提示词正文' })
  })

  it('preserves the legacy team prefix and never hides an incomplete prompt', () => {
    const head = '# 我们的身份与共同准则\n共同守则'
    const prefix = `${head}\n只有当前可见的工具与技能才可调用；缺少所需能力时说明未完成的检查，不猜测工具名称，不用其他通道绕过权限。`
    const body = '## 工作方式\n1. 先写清检索范围。'
    expect(splitTeamEthos(`${prefix}\n\n${body}`)).toEqual({ prefix, body })
    expect(rejoinTeamEthos(prefix, body)).toBe(`${prefix}\n\n${body}`)
    expect(splitTeamEthos(head)).toEqual({ prefix: '', body: head })
  })

  it('projects implicit built-in domain plugins without persisting them onto builtin plugin lists and maps host statuses', () => {
    const figuresBuiltin: Member = {
      ...member,
      id: 'werden-figures',
      plugins: [],
      mcpServers: [],
      permissions: { default: 'allow', mcp: 'ask', write_werden_dir: 'deny', overrides: {} },
    }
    const catalog = [{ id: 'werden-figures', label: '科研图表', kind: 'plugin' as const, status: 'ready' as const }]
    expect(implicitDomainPluginIds(figuresBuiltin, catalog)).toEqual(['werden-figures'])
    const projected = projectMember(figuresBuiltin, [], undefined, catalog)
    expect(projected.plugins).toEqual(['werden-figures'])
    expect(projected.permissions['werden-figures']).toBe('allow')

    const saved = applyDraft(figuresBuiltin, {
      plugins: ['werden-figures'],
      permissions: { 'werden-figures': 'restrict' },
      role: '更新后的职责',
    }, catalog)
    expect(saved.plugins).toEqual([])
    expect(saved.permissions.overrides['werden-figures']).toBe('restrict')
    expect(saved.role).toBe('更新后的职责')

    expect(mapInventoryStatus('available', 'active')).toBe('ready')
    expect(mapInventoryStatus('unavailable', 'missing_api_key')).toBe('missing-key')
    expect(mapInventoryStatus('unavailable', 'disconnected')).toBe('offline')
  })
})
