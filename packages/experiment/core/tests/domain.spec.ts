import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { ToolsService, type ToolExecutionInput, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry, ToolExecutionPipeline, ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import { decorate, Orchestrator } from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it, vi } from 'vitest'
import { protectedObjectState } from '@werden-science/dsh-contracts'
import { createEmptyExperimentDocument } from '../src/engines.ts'
import { domainTool, evaluateComputePolicy } from '../src/index.ts'

describe('experiment domain tool registry', () => {
  it('registers exactly the five production tools and referee-exclusive audit tool', () => {
    const ctx: any = {}
    const ids = ['dataset_register', 'experiment_lock_protocol', 'experiment_record_run', 'experiment_register_result_table', 'experiment_upsert_claim', 'audit_submit_report']
    const tools = ids.map(x => domainTool(ctx, x as any))
    expect(tools.map(t => t.name)).toEqual(['werden_dataset_register', 'werden_experiment_lock_protocol', 'werden_experiment_record_run', 'werden_experiment_register_result_table', 'werden_experiment_upsert_claim', 'werden_audit_submit_report'])
    expect(typeof evaluateComputePolicy).toBe('function')
  })

  it('validates the advertised protocol before DSH requests one approval and never writes during preparation', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-lock-approval-'))
    const ctx = new Context()
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't', slug: 'test', title: 'Test', phase: 'experimenting', updatedAt: 1 })
      const exp = await ws.createObject('experiment', 't', { title: 'Pilot' })
      const spec = ws.agents.get('werden-experiment')!
      ws.bindSession({ sessionId: 'owner', topicId: 't', presetId: spec.id, agentRevision: spec.revision, state: 'active', title: 'Owner' })
      const lock = domainTool(ctx, 'experiment_lock_protocol')
      expect(lock.parameters).toMatchObject({ properties: { payload: { properties: { protocol: { properties: {
        kind: { type: 'string' }, objective: { type: 'string' },
        calibration: { properties: { decision: { enum: ['pass', 'redesign', 'inconclusive'] }, calibrationTaskIds: { items: { type: 'string' } } } },
        apiBudget: { properties: { maxTokens: { type: 'integer' }, maxCalls: { type: 'integer' }, endpointNote: { type: 'string' } } },
      } } } } } })
      const request = vi.fn(async () => 'allowed-once')
      const register = () => () => {}
      ctx.provide('approval', { request } as never)
      ctx.provide('systemPrompt', { tools: register, section: register, context: register } as never)
      const toolsFiber = ctx.plugin(ToolsService)
      await toolsFiber.await()
      const native = new NativeToolRegistry('test-native')
      const releaseRoot = ctx.tools.setRoot(native)
      const agent = { id: 'owner', ctx, session: { snapshotEvents: () => [
        { seq: 1, type: 'turn/start', data: { turn: 1 } },
        { seq: 2, type: 'tool/call', data: { turn: 1, callId: 'commit' } },
      ] } } as unknown as NonNullable<ToolExecutionInput['agent']>
      const beforeRegistration = ToolStep.capture(ctx.tools, agent)
      const service = new Orchestrator(ws, {} as never)
      ctx.effect(() => service.registerSpecialistDomain({ presetId: spec.id, nodeKind: 'experiment', tools: [lock], skills: [], promptSection: '' }))
      decorate(ctx, service)
      ctx.emit('agent/created', { agent } as never)
      const pipeline = new ToolExecutionPipeline(ctx, {
        get: (name, scope) => ctx.tools.get(name, scope),
      })
      const prepare = (payload: unknown) => pipeline.prepare({
        name: lock.name, callId: 'lock', agent, signal: new AbortController().signal,
        arguments: { objectId: exp.id, expectedDraftRevision: exp.draftRevision, payload },
      } as ToolExecutionInput)
      const calibration = { required: true, baseline: 'A0', calibrationTaskIds: ['a', 'b'], attempted: 2, passed: 1,
        actionableFailures: 1, checkerValidated: true, holdoutIsolated: true, decision: 'pass' }
      const protocol = { objective: 'Measure drift', calibration, apiBudget: { maxCalls: 10, maxTokens: 5000 } }
      for (const [payload, message] of [
        [{}, 'protocol'], [{ protocol: { kind: 'confirmatory' } }, 'objective'],
        [{ protocol: { ...protocol, calibration: { required: true } } }, 'baseline'],
        [{ protocol: { ...protocol, apiBudget: { maxCalls: 'ten' } } }, 'maxCalls'],
        [{ protocol: { ...protocol, calibration: { ...calibration, criterion: 'custom' } } }, 'criterion'],
        [{ protocol: { ...protocol, apiBudget: { plannedCalls: 4 } } }, 'plannedCalls'],
        [{ protocol: { ...protocol, calibration: { ...calibration, holdoutIsolated: false } } }, '留出集'],
      ] as const) {
        expect(await prepare(payload)).toMatchObject({ result: { isError: true, error: { message: expect.stringContaining(message) } } })
      }
      for (const decision of ['pending', 'redesign', 'inconclusive']) {
        expect(await prepare({ protocol: { ...protocol, calibration: { ...calibration, decision } } })).toMatchObject({
          result: { isError: true, error: { message: expect.stringContaining('必须为 pass'), info: { code: 'CALIBRATION_REDESIGN' } } },
        })
      }
      // Exercise the actual DSH batch source, including its model-step visibility check.
      const batch = (toolStep: ToolStep, revision: number) => ctx.tools.execute({
        agent, toolStep, signal: new AbortController().signal,
        calls: [{ type: 'tool-call', id: 'commit' as ToolExecutionInput['callId'], name: lock.name,
          arguments: JSON.stringify({ objectId: exp.id, expectedDraftRevision: revision, payload: { protocol } }) }],
      })
      const hidden = await batch(beforeRegistration, exp.draftRevision)
      expect(hidden.results[0].result).toMatchObject({ isError: true, error: { info: { code: 'UNKNOWN_TOOL' } } })
      expect(request).not.toHaveBeenCalled()
      const ready = await prepare({ protocol })
      expect(ready.kind).toBe('dispatch')
      expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ toolName: lock.name }))
      await expect(ws.objects.read(exp.id, 'experiment.json')).rejects.toMatchObject({ code: 'ENOENT' })
      await ws.objects.writeDraft(exp.id, 'notes.md', 'Concurrent change', exp.draftRevision)
      expect(await pipeline.dispatch(ready.exec)).toMatchObject({ result: { isError: true, error: { info: { code: 'VERSION_CONFLICT' } } } })
      expect(request).toHaveBeenCalledTimes(1)
      await expect(ws.objects.read(exp.id, 'experiment.json')).rejects.toMatchObject({ code: 'ENOENT' })
      const current = ToolStep.capture(ctx.tools, agent)
      const revision = (await ws.objects.inspect(exp.id)).draftRevision
      request.mockResolvedValueOnce('rejected')
      const denied = await batch(current, revision)
      expect(denied.results[0].result).toMatchObject({ isError: true, error: { info: { code: 'APPROVAL_REJECTED' } } })
      await expect(ws.objects.read(exp.id, 'experiment.json')).rejects.toMatchObject({ code: 'ENOENT' })
      const committed = await batch(current, revision)
      expect(committed.results[0].result.isError).toBe(false)
      expect(request).toHaveBeenCalledTimes(3)
      expect(JSON.parse(await ws.objects.read(exp.id, 'experiment.json')).protocol.lock.locked).toBe(true)
      ctx.emit('agent/disposed', { agent } as never)
      expect(ctx.tools.get(lock.name, agent)).toBeUndefined()
      const withdrawn = await batch(current, revision)
      expect(withdrawn.results[0].result).toMatchObject({ isError: true, error: { info: { code: 'UNKNOWN_TOOL' } } })
      expect(request).toHaveBeenCalledTimes(3)
      releaseRoot()
      await expect(batch(current, revision)).rejects.toMatchObject({ code: 'TOOL_REGISTRY_UNAVAILABLE' })
      await toolsFiber.dispose()
      expect(ctx.get('tools')).toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it.each(['first lock', 'corrupt JSON', 'missing protocol'] as const)('handles %s on a new experiment without a dummy run', async scenario => {
    const root = mkdtempSync(join(tmpdir(), 'werden-first-lock-'))
    const ctx = new Context()
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't', slug: 'test', title: 'Test', phase: 'experimenting', updatedAt: 1 })
      const exp = await ws.createObject('experiment', 't', { title: 'Pilot' })
      const spec = ws.agents.get('werden-experiment')!
      ws.bindSession({ sessionId: 'owner', topicId: 't', presetId: spec.id, agentRevision: spec.revision, state: 'active', title: 'Owner' })
      const exec = { signal: new AbortController().signal, rootCallId: 'c', agent: { id: 'owner', session: { snapshotEvents: () => [
        { seq: 1, type: 'turn/start', data: { turn: 1 } }, { seq: 2, type: 'tool/call', data: { turn: 1, callId: 'c' } },
      ] } } } as unknown as ToolRunContext
      const lock = domainTool(ctx, 'experiment_lock_protocol')
      const call = (payload: Record<string, unknown>, revision = exp.draftRevision) =>
        lock.execute({ objectId: exp.id, expectedDraftRevision: revision, payload }, exec)
      const protocol = { objective: 'Measure drift', kind: 'confirmatory' }
      if (scenario === 'missing protocol') {
        await expect(call(protocol)).rejects.toThrow('payload.protocol')
        await expect(call({ protocol: {} })).rejects.toThrow('payload.protocol')
        await expect(ws.objects.read(exp.id, 'experiment.json')).rejects.toMatchObject({ code: 'ENOENT' })
      } else if (scenario === 'corrupt JSON') {
        // Simulate on-disk damage outside the validating object writer.
        writeFileSync(join(ws.pathFor('objectsRoot'), exp.id, 'draft', 'experiment.json'), '{bad')
        const { draftRevision } = await ws.objects.inspect(exp.id)
        await expect(call({ protocol }, draftRevision)).rejects.toThrow(SyntaxError)
        expect(await ws.objects.read(exp.id, 'experiment.json')).toBe('{bad')
      } else {
        expect(protectedObjectState('experiment', createEmptyExperimentDocument())).toEqual(protectedObjectState('experiment', undefined))
        const result = await call({ protocol }) as { draftRevision: number }
        expect(result.draftRevision).toBe(exp.draftRevision + 1)
        expect(JSON.parse(await ws.objects.read(exp.id, 'experiment.json'))).toMatchObject({
          protocol: { ...protocol, lock: { locked: true, protocolHash: expect.stringMatching(/^[a-f0-9]{64}$/) } },
          runs: [], evidenceChain: createEmptyExperimentDocument().evidenceChain,
        })
        await expect(call({ protocol })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
        await expect(call({ protocol }, result.draftRevision)).rejects.toThrow('amendmentReason')
      }
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('rejects cloned custom presets attempting to call werden_audit_submit_report directly', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-exp-role-'))
    const ctx = new Context()
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-role', slug: 't-role', title: 'Role isolation', phase: 'experimenting', updatedAt: 1 })
      const exp = await ws.createObject('experiment', 't-role', { title: 'Exp' })
      const na = { status: 'na' as const, note: '' }
      await ws.objects.writeStructuredDoc(exp.id, 'experiment', {
        schemaVersion: 1,
        protocol: { kind: 'confirmatory', objective: 'obj', variables: { independent: [], dependent: [], controlled: [] }, baselines: [], successAndKillCriteria: { primaryMetric: 'm', expectedDirection: 'higher', killThreshold: 'k' }, lock: { locked: false, postLockAmendments: [] } },
        repoRefs: [], runs: [], resultTables: [],
        evidenceChain: { evalIntegrityAudit: { auditorAgentId: 'werden-audit-referee', overallStatus: 'pending', checks: { dataLeakage: na, metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na, conversionPenaltyChecks: [] } }, claims: [], finalVerdict: { status: 'pending', summary: '' } },
      } as never, exp.draftRevision)

      const parentSpec = ws.agents.get('werden-experiment')!
      ws.bindSession({ sessionId: 'sess-exp', topicId: 't-role', presetId: parentSpec.id, agentRevision: parentSpec.revision, state: 'active', title: 'Exp Owner' })
      const clone = ws.agents.clone('werden-audit-referee', 'custom-audit-clone', 'Cloned Auditor')
      expect(clone.kind).toBe('custom')
      expect(clone.baseBuiltinId).toBe('werden-audit-referee')
      ws.bindSession({ sessionId: 'sess-clone', topicId: 't-role', presetId: clone.id, agentRevision: clone.revision, parentSessionId: 'sess-exp', state: 'active', title: 'Clone' })
      const exec = {
        signal: new AbortController().signal,
        rootCallId: 'call-1',
        agent: { id: 'sess-clone', session: { snapshotEvents: () => [{ seq: 1, type: 'turn/start', data: { turn: 1 } }, { seq: 2, type: 'tool/call', data: { turn: 1, callId: 'call-1' } }] } },
      } as unknown as ToolRunContext
      const auditTool = domainTool(ctx, 'audit_submit_report')
      await expect(auditTool.execute({
        objectId: exp.id,
        expectedDraftRevision: (await ws.objects.inspect(exp.id)).draftRevision,
        payload: { overallStatus: 'pass', checks: { dataLeakage: na, metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na } },
      }, exec)).rejects.toThrow('需要本课题活跃对象及授权分身')
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it.each(['experiment', 'manuscript'] as const)('names the missing structured %s record when auditing a draft-only object', async kind => {
    const root = mkdtempSync(join(tmpdir(), 'werden-exp-doc-'))
    const ctx = new Context()
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-doc', slug: 't-doc', title: 'Draft only', phase: 'experimenting', updatedAt: 1 })
      const exp = await ws.createObject(kind, 't-doc', { title: 'Draft-only object' })
      await ws.objects.writeDraft(exp.id, 'notes.md', 'Unstructured draft', exp.draftRevision)
      const spec = ws.agents.get('werden-audit-referee')!
      const parent = ws.agents.get(`werden-${kind}`)!
      ws.bindSession({ sessionId: 'sess-owner', topicId: 't-doc', presetId: parent.id, agentRevision: parent.revision, state: 'active', title: 'Owner' })
      ws.bindSession({ sessionId: 'sess-referee', topicId: 't-doc', presetId: spec.id, agentRevision: spec.revision, parentSessionId: 'sess-owner', state: 'active', title: 'Referee' })
      const exec = {
        signal: new AbortController().signal,
        rootCallId: 'call-2',
        agent: { id: 'sess-referee', session: { snapshotEvents: () => [{ seq: 1, type: 'turn/start', data: { turn: 1 } }, { seq: 2, type: 'tool/call', data: { turn: 1, callId: 'call-2' } }] } },
      } as unknown as ToolRunContext
      const na = { status: 'na' as const, note: '' }
      const run = domainTool(ctx, 'audit_submit_report').execute({
        objectId: exp.id,
        expectedDraftRevision: (await ws.objects.inspect(exp.id)).draftRevision,
        payload: { overallStatus: 'pass', checks: { dataLeakage: na, metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na } },
      }, exec)
      await expect(run).rejects.toMatchObject({ code: 'OBJECT_DOCUMENT_MISSING' })
      await expect(run).rejects.toThrow(`draft/${kind}.json`)
      expect((await ws.objects.inspect(exp.id)).draftFiles).not.toContain(`${kind}.json`)
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('bootstraps an empty draft/experiment.json automatically on werden_experiment_lock_protocol', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-exp-bootstrap-'))
    const ctx = new Context()
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-boot', slug: 't-boot', title: 'Bootstrap Topic', phase: 'experimenting', updatedAt: Date.now() })
      const exp = await ws.createObject('experiment', 't-boot', { title: '稀疏注意力微基准' })
      const spec = ws.agents.get('werden-experiment')!
      ws.bindSession({ sessionId: 'sess-exp', topicId: 't-boot', presetId: spec.id, agentRevision: spec.revision, state: 'active', title: 'Exp' })
      const exec = {
        signal: new AbortController().signal,
        rootCallId: 'call-lock',
        agent: { id: 'sess-exp', session: { snapshotEvents: () => [{ seq: 1, type: 'turn/start', data: { turn: 1 } }, { seq: 2, type: 'tool/call', data: { turn: 1, callId: 'call-lock' } }] } },
      } as unknown as ToolRunContext
      const res = await domainTool(ctx, 'experiment_lock_protocol').execute({
        objectId: exp.id,
        expectedDraftRevision: exp.draftRevision,
        payload: {
          protocol: {
            kind: 'exploratory',
            objective: '验证微基准吞吐',
            variables: { independent: ['sparse_mode'], dependent: ['throughput_tok_s'], controlled: ['seed'] },
            successAndKillCriteria: { primaryMetric: 'throughput_tok_s', expectedDirection: 'higher', killThreshold: 'ratio < 1.2' },
          },
        },
      }, exec) as { draftRevision: number; body: { isProtocolLocked: boolean } }
      expect(res.draftRevision).toBe(exp.draftRevision + 1)
      expect(res.body.isProtocolLocked).toBe(true)
      expect((await ws.objects.inspect(exp.id)).draftFiles).toContain('experiment.json')
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('stamps authoritative server UTC clock and rejects forged timestamps on werden_experiment_lock_protocol (BUG-W4-01)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-exp-clock-'))
    const ctx = new Context()
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-clock', slug: 't-clock', title: 'UTC Clock Topic', phase: 'experimenting', updatedAt: Date.now() })
      const exp = await ws.createObject('experiment', 't-clock', { title: 'UTC Clock Guard Exp' })
      const spec = ws.agents.get('werden-experiment')!
      ws.bindSession({ sessionId: 'sess-exp', topicId: 't-clock', presetId: spec.id, agentRevision: spec.revision, state: 'active', title: 'Exp' })
      const exec = {
        signal: new AbortController().signal,
        rootCallId: 'call-clock',
        agent: { id: 'sess-exp', session: { snapshotEvents: () => [{ seq: 1, type: 'turn/start', data: { turn: 1 } }, { seq: 2, type: 'tool/call', data: { turn: 1, callId: 'call-clock' } }] } },
      } as unknown as ToolRunContext

      const lockTool = domainTool(ctx, 'experiment_lock_protocol')
      // LLM-facing payload schema must not expose timestamp
      const payloadProps = (lockTool.parameters as {
        properties: { payload: { properties: Record<string, unknown> } }
      }).properties.payload.properties
      expect(payloadProps).not.toHaveProperty('timestamp')

      // Attempting to inject a forged future UTC+8 wall-clock string with trailing Z is rejected outright
      const forgedFutureUtc8 = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString()
      await expect(lockTool.execute({
        objectId: exp.id,
        expectedDraftRevision: exp.draftRevision,
        payload: {
          timestamp: forgedFutureUtc8,
          protocol: {
            kind: 'confirmatory',
            objective: '验证服务端时钟锁板',
            variables: { independent: ['method'], dependent: ['accuracy'], controlled: ['seed'] },
            successAndKillCriteria: { primaryMetric: 'accuracy', expectedDirection: 'higher', killThreshold: 'delta < 0.01' },
          },
        } as never,
      }, exec)).rejects.toMatchObject({ code: 'INVALID_ARGS' })

      // Valid lock call stamps authoritative server UTC clock
      const beforeLock = Date.now()
      const first = await lockTool.execute({
        objectId: exp.id,
        expectedDraftRevision: exp.draftRevision,
        payload: {
          protocol: {
            kind: 'confirmatory',
            objective: '验证服务端时钟锁板',
            variables: { independent: ['method'], dependent: ['accuracy'], controlled: ['seed'] },
            successAndKillCriteria: { primaryMetric: 'accuracy', expectedDirection: 'higher', killThreshold: 'delta < 0.01' },
          },
        },
      }, exec) as { draftRevision: number }
      const afterLock = Date.now()

      const lockedDoc = JSON.parse(await ws.objects.read(exp.id, 'experiment.json')) as {
        protocol: { lock: { locked: boolean; lockedAt: string; postLockAmendments: { amendedAt: string }[] } }
      }
      expect(lockedDoc.protocol.lock.locked).toBe(true)
      expect(lockedDoc.protocol.lock.lockedAt).not.toBe(forgedFutureUtc8)
      const lockedMs = Date.parse(lockedDoc.protocol.lock.lockedAt)
      expect(lockedMs).toBeGreaterThanOrEqual(beforeLock)
      expect(lockedMs).toBeLessThanOrEqual(afterLock)

      // Post-lock amendments must also stamp authoritative server UTC clock
      const beforeAmend = Date.now()
      await lockTool.execute({
        objectId: exp.id,
        expectedDraftRevision: first.draftRevision,
        payload: {
          protocol: { objective: '锁后修正目标说明' },
          amendmentReason: '补充对照组说明',
          diffSummary: '更新 objective',
        },
      }, exec)
      const afterAmend = Date.now()

      const amendedDoc = JSON.parse(await ws.objects.read(exp.id, 'experiment.json')) as {
        protocol: { lock: { postLockAmendments: { amendedAt: string }[] } }
      }
      const amendedAt = amendedDoc.protocol.lock.postLockAmendments[0]?.amendedAt
      expect(amendedAt).toBeDefined()
      expect(amendedAt).not.toBe(forgedFutureUtc8)
      const amendedMs = Date.parse(amendedAt!)
      expect(amendedMs).toBeGreaterThanOrEqual(beforeAmend)
      expect(amendedMs).toBeLessThanOrEqual(afterAmend)
    } finally {
      await ctx.fiber.dispose()
      expect(ctx.get('werdenWorkspace')).toBeUndefined()
      rmSync(root, { recursive: true, force: true })
    }
  })
})
