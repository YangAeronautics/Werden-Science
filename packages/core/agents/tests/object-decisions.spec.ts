import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { decisionProvenance, type ObjectDecisionRecord } from '@werden-science/dsh-contracts'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as agents from '../src/index.ts'

const topicId = 'topic', sessionId = 'specialist', presetId = 'werden-literature'
const toolName = 'werden_survey_confirm_gap', action = 'survey-gap'
const document = (ownership: string) => ({ schemaVersion: 1, brief: { mode: 'whale', domain: 'synthetic test', researchQuestions: [] },
  cognition: { taxonomy: { axes: [], branches: [], milestones: [], emptyCells: [], straddlers: [] }, comparison: { fields: [], rows: [] },
    insights: { consensus: [], contradictions: [], opportunities: [{ id: 'gap', kind: 'validated_gap', origin: 'method_limit', title: 'test gap',
      statement: 'unmeasured response', whyItMatters: 'compare methods', ownership,
      validation: { altPhrasingsSearched: ['a', 'b'], recentVenuesChecked: true, arxivChecked: true, evidenceOfAbsence: 'test only', confidence: 'low' } }] } }, papers: [] })
const forbidden = { code: 'DECISION_FORBIDDEN' }
let ctx: Context, root: string, objectId: string, permission: string
const service = () => ctx.werdenAgents.objectDecisions
const ws = () => ctx.werdenWorkspace
const signal = () => new AbortController().signal
const apply = vi.fn(async (row: ObjectDecisionRecord, signal: AbortSignal, verify: () => void) => {
  signal.throwIfAborted()
  const provenance = decisionProvenance(row, action, toolName)
  return ws().objects.writeStructuredDoc(row.objectId, 'survey', document('user_confirmed'), row.expectedRevision, provenance, verify)
})
const native = (outcome = 'allowed-once', extra: unknown[] = [], owner = sessionId) => ({
  name: toolName, callId: 'tool', rootCallId: 'tool', signal: signal(), agent: { id: owner, session: { snapshotEvents: () => [
    { type: 'turn/start', seq: 4, data: { turn: 1 } }, { type: 'tool/call', seq: 5, data: { name: toolName, turn: 1, callId: 'tool' } },
    { type: 'approval/asked', seq: 6, data: { id: 'ask', callId: 'tool', toolName } },
    { type: 'approval/decided', seq: 7, data: { id: 'ask', outcome } }, ...extra,
  ] } },
}) as unknown as ToolRunContext
const proposal = () => ({ action, sessionId, objectId, expectedRevision: 1, summary: 'Confirm test gap: unmeasured response',
  payload: { gapId: 'gap', provenance: { topicId, sessionId, agentId: presetId, turnSeq: 4, createdAt: 1 } } })
const propose = (exec = native()) => service().propose(proposal(), exec.signal, exec)
function card() {
  const row = service().pending(sessionId)[0]!
  const answer = { decision: 'accept', expectedRevision: row.expectedRevision, digest: row.digest } as const
  return { row, answer, accept: () => service().answer(sessionId, row.id, answer, signal()) }
}
async function open() {
  ctx = new Context()
  ctx.provide('workspaceRegistry', { create: async () => ({ id: 'isolated' }) } as never)
  ctx.provide('sessionController', { state: async () => ({ running: false }) } as never)
  ctx.provide('agents', { list: () => [] } as never)
  await ctx.plugin(workspace, { dataRoot: root }).await()
  await ctx.plugin(agents).await()
  ctx.effect(() => service().attachAuthority(async () => permission))
  const plugin = ctx.plugin({ name: 'isolated-domain', inject: ['werdenAgents'], apply(domain: Context) {
    domain.effect(() => domain.werdenAgents.registerSpecialistDomain({ presetId, nodeKind: 'survey', skills: [], promptSection: '', tools: [{ name: toolName } as never] }))
    domain.effect(() => domain.werdenAgents.objectDecisions.register(action, { toolName, apply }))
  } })
  await plugin.await()
  return plugin
}
let plugin: Awaited<ReturnType<typeof open>>
beforeEach(async () => {
  apply.mockClear()
  permission = 'workspace-write'
  root = mkdtempSync(join(tmpdir(), 'werden-decisions-service-'))
  plugin = await open()
  for (const id of [topicId, 'other']) ws().upsertTopic({ id, slug: id, title: id, updatedAt: 0, phase: 'ideating' })
  ws().bindSession({ sessionId, topicId, presetId, title: 'isolated operator' })
  objectId = (await ws().createObject('survey', topicId)).id
  await ws().objects.writeStructuredDoc(objectId, 'survey', document('ai_suggested'), 0)
})
afterEach(async () => {
  await ctx.fiber.dispose()
  expect(ctx.get('werdenAgents')).toBeUndefined()
  expect(ctx.get('werdenObjects')).toBeUndefined()
  rmSync(root, { recursive: true, force: true })
})

it('does not mistake full access, a different agent, an old grant or withdrawal for authorization', async () => {
  for (const outcome of ['rejected', 'cancelled', 'unavailable']) await expect(propose(native(outcome))).rejects.toMatchObject(forbidden)
  await expect(propose(native('allowed-once', [], 'other'))).rejects.toMatchObject(forbidden)
  await expect(propose(native('allowed-once', [{ type: 'turn/start', seq: 8, data: { turn: 2 } }]))).rejects.toMatchObject(forbidden)
  await expect(propose(native('allowed-once', [
    { type: 'approval/asked', seq: 8, data: { id: 'deny', callId: 'tool', toolName } },
    { type: 'approval/decided', seq: 9, data: { id: 'deny', outcome: 'rejected' } },
  ]))).rejects.toMatchObject(forbidden)
  permission = 'danger-full-access'
  await expect(propose()).rejects.toMatchObject(forbidden)
  permission = 'read-only'
  await expect(propose()).rejects.toMatchObject(forbidden)
  expect(service().pending(sessionId)).toEqual([])
  expect(apply).not.toHaveBeenCalled()
})

it('rejects wrong role/placement, stale approval, permission change and a new role revision', async () => {
  ws().shareObject('other', objectId)
  ws().bindSession({ sessionId: 'foreign', topicId: 'other', presetId, title: 'sharing' })
  await expect(service().propose({ ...proposal(), sessionId: 'foreign' }, signal(), native('allowed-once', [], 'foreign'))).rejects.toMatchObject(forbidden)
  ws().bindSession({ sessionId: 'ineligible', topicId, presetId: 'werden-manuscript', title: 'manuscript' })
  await expect(service().propose({ ...proposal(), sessionId: 'ineligible' }, signal(), native('allowed-once', [], 'ineligible'))).rejects.toMatchObject(forbidden)
  await propose()
  const { row, answer, accept } = card()
  await expect(service().answer('foreign', row.id, answer, signal())).rejects.toMatchObject({ code: 'DECISION_NOT_FOUND' })
  await expect(service().answer(sessionId, row.id, { ...answer, digest: '0'.repeat(64) }, signal())).rejects.toMatchObject({ code: 'DECISION_CONFLICT' })
  await expect(service().answer(sessionId, row.id, { ...answer, expectedRevision: 2 }, signal())).rejects.toMatchObject({ code: 'DECISION_CONFLICT' })
  permission = 'read-only'
  await expect(accept()).rejects.toMatchObject(forbidden)
  permission = 'workspace-write'
  const agent = ws().agents.get(presetId)!
  ws().agents.save({ ...agent, permissions: { ...agent.permissions, overrides: { ...agent.permissions.overrides, [toolName]: 'deny' } } }, agent.revision)
  await expect(accept()).rejects.toMatchObject(forbidden)
  expect(service().pending(sessionId)).toEqual([])
  expect(apply).not.toHaveBeenCalled()
})

it('uses a single CAS admission, reuses the applied receipt and never treats a contrary answer as a retry', async () => {
  const first = await propose()
  expect((await propose()).id).toBe(first.id)
  const { row, answer, accept } = card()
  expect((await ws().objects.inspect(objectId)).draftRevision).toBe(1)
  const both = await Promise.all([accept(), accept()])
  expect(both.map(value => value.status)).toContain('applied')
  expect(apply).toHaveBeenCalledTimes(1)
  const stored = await accept()
  expect(stored).toMatchObject({ status: 'applied', draftRevision: 2 })
  expect(JSON.parse(await ws().objects.read(objectId, 'survey.json'))).toEqual(document('user_confirmed'))
  expect(await accept()).toEqual(stored)
  await expect(service().answer(sessionId, row.id, { ...answer, decision: 'decline' }, signal())).rejects.toMatchObject({ code: 'DECISION_CONFLICT' })
  expect(apply).toHaveBeenCalledTimes(1)
  expect((await ws().objects.inspect(objectId)).draftRevision).toBe(2)
})

it('returns conflict and no write when the draft changed after the proposal', async () => {
  await propose()
  const { accept } = card()
  await ws().objects.writeDraft(objectId, 'notes.md', 'newer draft', 1)
  expect(await accept()).toMatchObject({ status: 'conflict' })
  expect(await accept()).toMatchObject({ status: 'conflict' })
  expect(apply).not.toHaveBeenCalled()
  expect((await ws().objects.inspect(objectId)).draftRevision).toBe(2)
})

it('keeps a pending suggestion over ordinary restart, but permanently revokes it on a single plugin disable', async () => {
  const { id } = await propose()
  await ctx.fiber.dispose()
  plugin = await open()
  expect(service().pending(sessionId)[0]?.id).toBe(id)
  await plugin.dispose()
  expect(service().pending(sessionId)).toEqual([])
  expect(ws().objectDecisions.get(id, sessionId, topicId).status).toBe('expired')
  await ctx.fiber.dispose()
  plugin = await open()
  expect(service().pending(sessionId)).toEqual([])
  expect((await propose()).id).not.toBe(id)
  expect(apply).not.toHaveBeenCalled()
})

it('cancels queued execution and report edits on withdrawal, with no write on disposal', async () => {
  await propose()
  const { row, accept } = card()
  const reached = Promise.withResolvers<void>()
  apply.mockImplementationOnce(async (_row, signal, verify) => {
    reached.resolve()
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
    verify()
    throw Error('unreachable')
  })
  const running = accept()
  await reached.promise
  service().permissionChanged(sessionId)
  await expect(running).rejects.toMatchObject({ name: 'AbortError' })
  expect(ws().objectDecisions.get(row.id, sessionId, topicId).status).toBe('failed')
  expect((await ws().objects.inspect(objectId)).draftRevision).toBe(1)
  const edit = Promise.withResolvers<void>()
  const release = service().register('experiment-report', { toolName: 'werden_experiment_propose_report', apply,
    async report(_id, _topic, _body, signal) {
      edit.resolve()
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      signal.throwIfAborted()
      throw Error('unreachable')
    } })
  const exp = await ws().createObject('experiment', topicId)
  ws().bindSession({ sessionId: 'auto', topicId, presetId: 'werden-supervisor', title: 'supervisor' })
  const editing = service().report!(exp.id, topicId, { sessionId: 'auto' }, signal())
  await edit.promise
  release()
  await expect(editing).rejects.toMatchObject({ name: 'AbortError' })
  expect(service().report).toBeUndefined()
  expect((await ws().objects.inspect(exp.id)).draftRevision).toBe(0)
})
