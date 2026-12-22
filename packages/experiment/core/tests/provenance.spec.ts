import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, describe, expect, it } from 'vitest'
import { domainTool } from '../src/index.ts'

const na = { status: 'na' as const, note: '' }
const document = () => ({
  schemaVersion: 1 as const,
  protocol: { kind: 'exploratory' as const, objective: 'Measure drift', variables: { independent: [], dependent: ['drift'], controlled: [] }, baselines: [], successAndKillCriteria: { primaryMetric: 'drift', expectedDirection: 'lower' as const, killThreshold: 'none' }, lock: { locked: false, postLockAmendments: [] } },
  repoRefs: [], runs: [], resultTables: [],
  evidenceChain: { evalIntegrityAudit: { auditorAgentId: 'audit', overallStatus: 'pending' as const, checks: { dataLeakage: na, metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na, conversionPenaltyChecks: [] } }, claims: [], finalVerdict: { status: 'pending' as const, summary: '' } },
})

describe('experiment tool turn provenance and revision errors', () => {
  const roots: string[] = []
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

  it('persists host-turn provenance, reports revision conflicts, and rejects unavailable provenance', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-experiment-')); roots.push(root)
    const ctx = new Context()
    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'experiment-ws' }) } as never)
    ctx.provide('sessionController', { create: async () => ({}), prompt: async () => ({}), cancel: async () => ({}), events: async () => ({ records: [], hasMore: false }), state: async () => ({ running: false }) } as never)
    ctx.provide('agents', { list: () => [], get: () => undefined } as never)
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't1', slug: 'experiment', title: 'Experiment', updatedAt: 0, phase: 'experimenting' })
    const sessionId = 'experiment-session'
    ws.bindSession({ sessionId, presetId: 'werden-experiment', topicId: 't1', title: 'Experimenter' })
    ws.activateBinding(sessionId)
    const obj = await ws.createObject('experiment', 't1', { title: 'Test experiment' })
    const first = await ws.objects.writeStructuredDoc(obj.id, 'experiment', document(), obj.draftRevision)
    const events = [
      { type: 'turn/start', seq: 3, data: { turn: 1 } },
      { type: 'tool/call', seq: 4, data: { turn: 1, callId: 'root-call' } },
    ]
    const exec = { rootCallId: 'root-call', signal: new AbortController().signal, agent: { id: sessionId, session: { snapshotEvents: () => events } } } as unknown as ToolRunContext
    const tool = domainTool({ werdenWorkspace: ws } as never, 'experiment_upsert_claim')
    const args = { objectId: obj.id, expectedDraftRevision: first.draftRevision, payload: { claim: { claimId: 'CLM-01', title: 'Claim', l1Sources: { runIds: [] }, l2Derived: { generationMode: 'manual_unbacked', derivedValues: [] }, l3Statement: { text: 'Drift decreased', basisMetrics: { settingsCount: 1, replicatesCount: 1, hasFairlyTunedBaseline: false, hasStatisticalCI: false, hasControlledAblation: false, hasMechanisticEvidence: false, hasBoundsAnalysis: false, hasPreregisteredReplication: false }, claimedLevel: 1 } } } }

    await expect(tool.execute({ ...args, expectedDraftRevision: obj.draftRevision }, exec)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
    const missingTurn = { ...exec, agent: { id: sessionId, session: { snapshotEvents: () => [] } } } as unknown as ToolRunContext
    await expect(tool.execute(args, missingTurn)).rejects.toMatchObject({ code: 'TURN_PROVENANCE_UNAVAILABLE' })
    const result = await tool.execute(args, exec) as { draftRevision: number }
    expect(result.draftRevision).toBe(first.draftRevision + 1)
    expect(await ws.objects.inspect(obj.id)).toMatchObject({ provenance: { topicId: 't1', sessionId, agentId: 'werden-experiment', turnSeq: 3 } })

    const binding = ws.getBinding(sessionId)!
    ws.archiveBinding(sessionId, binding.revision)
    await expect(tool.execute({ ...args, expectedDraftRevision: result.draftRevision }, exec)).rejects.toMatchObject({ name: 'ToolArgsError' })
    await ctx.fiber.dispose()
  })
})
