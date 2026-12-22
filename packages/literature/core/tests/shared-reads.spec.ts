import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { sharedReadNames } from '@werden-science/dsh-agents'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import * as literature from '../src/index.ts'
import { researchTools } from '../src/research-tools.ts'

const exec = (id: string) => ({
  rootCallId: 'read-call',
  agent: { id, session: { snapshotEvents: () => [
    { type: 'turn/start', seq: 9, data: { turn: 1 } }, { type: 'tool/call', seq: 11, data: { turn: 1, callId: 'read-call' } },
  ] } },
  signal: new AbortController().signal,
}) as ToolRunContext

it('shares exactly the eight read-only tools with every managed session and withdraws them on disable', async () => {
  const ctx = new Context(), root = mkdtempSync(join(tmpdir(), 'werden-shared-'))
  try {
    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'science-root' }) })
    ctx.provide('sessionController', { create: async (r: { sessionId: string; agentPreset: string }) => r })
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    const fiber = ctx.plugin(literature); await fiber.await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't', slug: 'survey', title: '调查', phase: 'surveying', updatedAt: 0 })
    const reader = await ctx.werdenAgents.ensureSession({ presetId: 'werden-ideation', topicId: 't' })
    const supervisor = await ctx.werdenAgents.ensureSession({ presetId: 'werden-supervisor', topicId: 't' })
    const ideation = ws.agents.get('werden-ideation')!
    const names = () => ctx.werdenAgents.domainFor(ideation).tools.map(tool => tool.name)
    expect(new Set(names())).toEqual(new Set(sharedReadNames))
    expect(sharedReadNames.size).toBe(8)
    const owners = ctx.werdenAgents.domainFor(ideation).toolOwners!
    expect(owners.get('werden_material_search')).toContain('werden-literature')
    for (const write of ['werden_material_pin', 'werden_survey_card_upsert', 'werden_survey_report_write', 'literature_save_survey_note', 'werden_paper_import']) {
      expect(names()).not.toContain(write)
    }

    const read = (name: string) => ctx.werdenAgents.domainFor(ideation).tools.find(tool => tool.name === name)!
    const search = read('werden_material_search')
    await expect(search.execute({ query: 'trial' }, exec(reader.sessionId))).resolves.toMatchObject({ retrievalMode: 'R0', materials: [] })
    await expect(search.execute({ query: 'trial' }, exec(supervisor.sessionId))).resolves.toMatchObject({ retrievalMode: 'R0', materials: [] })
    await expect(search.execute({ query: 'trial' }, exec('stranger'))).rejects.toThrow('可读取公共素材库')
    await expect(read('werden_library_search').execute({ query: 'trial' }, exec(supervisor.sessionId))).resolves.toMatchObject({ papers: [], degraded: false })

    const pin = researchTools(ctx).find(tool => tool.name === 'werden_material_pin') as ToolDefinition
    await expect(pin.execute({ materialId: 'missing' }, exec(reader.sessionId))).rejects.toThrow('文献会话')

    await fiber.dispose()
    expect(ctx.get('werdenLiterature')).toBeUndefined()
    expect(ctx.werdenAgents.listDomains()).toEqual([])
    expect(names()).toEqual([])
    expect(ctx.werdenAgents.domainFor(ws.agents.get('werden-supervisor')!).tools).toEqual([])
  } finally { await ctx.fiber.dispose(); rmSync(root, { recursive: true, force: true }) }
})
