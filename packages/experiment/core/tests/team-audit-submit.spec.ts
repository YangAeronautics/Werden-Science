import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as workspace from '@werden-science/dsh-workspace'
import * as agents from '@werden-science/dsh-agents'
import * as experiment from '../src/index.ts'
import { domainTool } from '../src/index.ts'

describe('werden_team_audit_submit custom read-only auditor isolation', () => {
  it('permits custom L2 restrict -auditor to submit deterministic audit reports while rejecting explorers and disposing cleanly', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'werden-team-audit-'))
    const ctx = new Context()
    ctx.provide('sessionController', { create: async () => ({ sessionId: 's' }), prompt: async () => ({}), events: async () => ({ records: [] }), cancel: () => {} } as never)
    ctx.provide('workspaceRegistry', { resolveByPath: () => undefined } as never)
    ctx.provide('agents', { list: () => [], get: () => undefined } as never)

    const wsFiber = ctx.plugin(workspace, { dataRoot })
    await wsFiber.await()
    const agentsFiber = ctx.plugin(agents)
    await agentsFiber.await()
    const expFiber = ctx.plugin(experiment)
    await expFiber.await()

    try {
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-exp', title: '医学正式实验', slug: 'med-exp', phase: 'experimenting', updatedAt: 1 })
      const expObj = await ws.createObject('experiment', 't-exp', { title: 'ELSA失能回归', position: { x: 0, y: 0 } })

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

      const experimenter = ws.agents.save({
        id: 'med-experimenter',
        name: '医学实验员',
        role: '实验',
        kind: 'custom',
        baseBuiltinId: 'werden-experiment',
        runtime: 'dsh-native',
        mode: 'subagent',
        model: 'auto',
        tone: 2,
        skills: [],
        plugins: [],
        mcpServers: [],
        permissions: { default: 'allow', write_werden_dir: 'deny', mcp: 'ask', overrides: {} },
        hierarchy: { parentAgentId: lead.id },
        systemPrompt: 'experimenter',
      }, 0)

      const auditor = ws.agents.save({
        id: 'med-auditor',
        name: '医学独立审计官',
        role: '只读审计',
        kind: 'custom',
        baseBuiltinId: 'werden-audit-referee',
        runtime: 'dsh-native',
        mode: 'subagent',
        model: 'auto',
        tone: 1,
        skills: [],
        plugins: [],
        mcpServers: [],
        permissions: { default: 'restrict', write_werden_dir: 'deny', mcp: 'restrict', overrides: {} },
        hierarchy: { parentAgentId: lead.id },
        systemPrompt: 'auditor',
      }, 0)

      ws.bindSession({ sessionId: 'sess-lead', presetId: lead.id, topicId: 't-exp', title: '总控', runtime: 'dsh-native', agentRevision: lead.revision })
      ws.bindSession({ sessionId: 'sess-exp', presetId: experimenter.id, topicId: 't-exp', title: '实验', runtime: 'dsh-native', agentRevision: experimenter.revision, parentSessionId: 'sess-lead' })
      ws.bindSession({ sessionId: 'sess-aud', presetId: auditor.id, topicId: 't-exp', title: '审计', runtime: 'dsh-native', agentRevision: auditor.revision, parentSessionId: 'sess-lead' })

      const mkExec = (sessionId: string) => ({
        signal: new AbortController().signal,
        rootCallId: 'c1',
        agent: {
          id: sessionId,
          session: {
            snapshotEvents: () => [
              { seq: 1, type: 'turn/start', data: { turn: 1 } },
              { seq: 2, type: 'tool/call', data: { turn: 1, callId: 'c1' } },
            ],
          },
        },
      })

      // 1. Experimenter initializes and locks SAP protocol
      const lockTool = domainTool(ctx, 'experiment_lock_protocol')
      const locked = await lockTool.execute(
        {
          objectId: expObj.id,
          expectedDraftRevision: 0,
          payload: {
            protocol: {
              objective: '检验童年逆境与6年新发ADL失能关联',
              calibration: { required: false, notApplicableReason: '观察性纵向队列关联分析' },
            },
          },
        } as never,
        mkExec('sess-exp') as never,
      )
      expect(locked.draftRevision).toBe(1)

      const validAuditPayload = {
        overallStatus: 'pass',
        checks: {
          dataLeakage: { status: 'pass', note: 'SHARE W7 保留集零触碰' },
          metricSemantics: { status: 'pass', note: 'HR 与 6 年绝对风险差 RD 独立复算一致' },
          alignmentAndEdgeCases: { status: 'pass', note: '基线既往 ADL 失能已100%剔除，无连接膨胀' },
          formulaVsCode: { status: 'pass', note: '离散时间风险模型与权重代码核对无误' },
        },
        finalVerdict: { status: 'supported', summary: '通过独立复算质量审计' },
      }

      // 2. Experimenter MUST NOT be allowed to self-sign `werden_team_audit_submit`
      const teamAuditTool = domainTool(ctx, 'team_audit_submit')
      await expect(
        teamAuditTool.execute(
          { objectId: expObj.id, expectedDraftRevision: 1, payload: validAuditPayload } as never,
          mkExec('sess-exp') as never,
        ),
      ).rejects.toThrow(/授权分身/)

      // 3. Independent read-only `med-auditor` submits deterministic audit verdict
      const auditResult = await teamAuditTool.execute(
        {
          objectId: expObj.id,
          expectedDraftRevision: 1,
          payload: validAuditPayload,
        } as never,
        mkExec('sess-aud') as never,
      )
      expect(auditResult.draftRevision).toBe(2)
      const savedDoc = JSON.parse(await ws.objects.read(expObj.id, 'experiment.json')) as {
        evidenceChain: { evalIntegrityAudit: { auditorAgentId: string; overallStatus: string } }
      }
      expect(savedDoc.evidenceChain.evalIntegrityAudit.auditorAgentId).toBe('med-auditor')
      expect(savedDoc.evidenceChain.evalIntegrityAudit.overallStatus).toBe('pass')
    } finally {
      await expFiber.dispose()
      await agentsFiber.dispose()
      await wsFiber.dispose()
      await ctx.fiber.dispose()
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })
})
