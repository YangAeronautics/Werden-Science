import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as workspace from '@werden-science/dsh-workspace'
import * as agents from '@werden-science/dsh-agents'
import * as ideation from '../src/index.ts'

describe('custom L2 subagent scope resolution via baseBuiltinId in werden-ideation', () => {
  it('allows custom subagents with baseBuiltinId=werden-ideation to write candidates while blocking unrelated roles and disposing cleanly', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'werden-ideation-custom-'))
    const ctx = new Context()
    ctx.provide('sessionController', { create: async () => ({ sessionId: 's' }), prompt: async () => ({}), events: async () => ({ records: [] }), cancel: () => {} } as never)
    ctx.provide('workspaceRegistry', { resolveByPath: () => undefined } as never)
    ctx.provide('agents', { list: () => [], get: () => undefined } as never)
    const wsFiber = ctx.plugin(workspace, { dataRoot })
    await wsFiber.await()
    const agentsFiber = ctx.plugin(agents)
    await agentsFiber.await()
    const ideationFiber = ctx.plugin(ideation)
    await ideationFiber.await()

    try {
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-med', title: '医学选题课题', slug: 'med-idea', phase: 'ideating', updatedAt: 1 })
      const created = await ws.createObject('idea', 't-med', { title: '候选池', position: { x: 0, y: 0 } })

      const lead = ws.agents.save({
        id: 'med-lead',
        name: '医学总控',
        role: '总控',
        kind: 'custom',
        baseBuiltinId: 'werden-experiment',
        runtime: 'dsh-native',
        mode: 'all',
        model: 'auto',
        tone: 2,
        skills: [],
        plugins: [],
        mcpServers: [],
        permissions: { default: 'allow', write_werden_dir: 'deny', mcp: 'ask', overrides: {} },
        hierarchy: { parentAgentId: 'werden-supervisor' },
        systemPrompt: 'lead',
      }, 0)
      const customIdeator = ws.agents.save({
        id: 'med-ideator',
        name: '医学构想员',
        role: '构想',
        kind: 'custom',
        baseBuiltinId: 'werden-ideation',
        runtime: 'dsh-native',
        mode: 'subagent',
        model: 'auto',
        tone: 2,
        skills: [],
        plugins: [],
        mcpServers: [],
        permissions: { default: 'allow', write_werden_dir: 'deny', mcp: 'ask', overrides: {} },
        hierarchy: { parentAgentId: lead.id },
        systemPrompt: 'ideator',
      }, 0)

      ws.bindSession({
        sessionId: 'sess-med-lead',
        presetId: lead.id,
        topicId: 't-med',
        title: '总控',
        runtime: 'dsh-native',
        agentRevision: lead.revision,
      })
      ws.bindSession({
        sessionId: 'sess-med-ideator',
        presetId: customIdeator.id,
        topicId: 't-med',
        title: '构想',
        runtime: 'dsh-native',
        agentRevision: customIdeator.revision,
        parentSessionId: 'sess-med-lead',
      })

      const upsertTool = ctx.werdenIdeation.tools.author.find(t => t.name === 'werden_idea_upsert_candidates')!
      const fakeExec = {
        signal: new AbortController().signal,
        rootCallId: 'call-1',
        agent: {
          id: 'sess-med-ideator',
          session: {
            snapshotEvents: () => [
              { seq: 1, type: 'turn/start', data: { turn: 1 } },
              { seq: 2, type: 'tool/call', data: { turn: 1, callId: 'call-1' } },
            ],
          },
        },
      }
      const sampleCandidates = [
        {
          id: 'C1',
          title: '心肾共病与6年新发ADL失能',
          lens: 'failure_boundary',
          originMode: 'problem_first',
          ifThenDraft: '如果基线eGFR<60合并心脏病，则6年新发ADL失能风险高于单一慢病组',
          summary: '探讨器官功能储备叠加效应',
          status: 'raw',
        },
      ]
      const res = await upsertTool.execute(
        {
          objectId: created.id,
          expectedDraftRevision: 0,
          goal: '探索老年心肾共病与失能关联',
          mode: 'refine',
          candidates: sampleCandidates,
        } as never,
        fakeExec as never,
      )
      expect((res as { draftRevision: number }).draftRevision).toBe(1)

      // Unbound or wrong-base session must still be rejected
      await expect(
        upsertTool.execute(
          { objectId: created.id, expectedDraftRevision: 1, candidates: sampleCandidates } as never,
          { ...fakeExec, agent: { ...fakeExec.agent, id: 'non-existent' } } as never,
        ),
      ).rejects.toMatchObject({ code: 'OBJECT_SCOPE_DENIED' })
    } finally {
      await ideationFiber.dispose()
      await agentsFiber.dispose()
      await wsFiber.dispose()
      await ctx.fiber.dispose()
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })
})
