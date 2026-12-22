import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Orchestrator, type SessionHost } from '../src/orchestrator.ts'
import type { RuntimeHandler, StartRun } from '../src/runtime/adapters.ts'

const topicId = 'study'
const task = 'Compare the two evidence tables.'
let root: string, ctx: Context, service: Orchestrator, objectId: string
const prompt = vi.fn<SessionHost['prompt']>(async () => undefined)

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'werden-delegate-'))
  ctx = new Context()
  await ctx.plugin(workspace, { dataRoot: root }).await()
  prompt.mockClear()
  service = new Orchestrator(ctx.werdenWorkspace, { create: async req => req, prompt, admit: async () => 'absent', cancel() {} })
  service.ws.upsertTopic({ id: topicId, slug: topicId, title: 'Study', phase: 'surveying', updatedAt: 1 })
  objectId = (await ctx.werdenObjects.create('survey', topicId)).id
})

afterEach(async () => {
  try { await service.dispose() } finally {
    try { await ctx.fiber.dispose() } finally { rmSync(root, { recursive: true, force: true }) }
  }
})

function externalMember() {
  const spec = service.ws.agents.get('werden-ideation')!
  return service.ws.agents.save({ ...spec, id: 'external-table-reviewer', kind: 'external', runtime: 'codex', systemPrompt: 'Verify table headings.' }, 0)
}
it('keeps the supervisor workflow out of external prompts without dropping other skills', async () => {
  const spec = externalMember()
  const member = service.ws.agents.save({ ...spec, skills: ['project-manager', 'acceptance-checks'] }, spec.revision)
  const run = vi.fn(async (_req: StartRun) => ({ summary: 'Checked.' }))
  service.delegation.register({ id: 'codex', probe: ready, run })
  const waiting = await service.delegation.start({ agentId: member.id, objectId, task })
  await service.delegation.approve(waiting.runId)
  await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
  const skills = run.mock.calls[0]?.[0].skills
  expect(skills).toHaveLength(1)
  expect(skills?.[0]).not.toContain('werden_continuity_dismiss')
})

const ready = async () => ({ available: true, degraded: false })

it('waits for approval, runs the captured revision, redacts logs and steers the result to its supervisor', async () => {
  const member = externalMember()
  const supervisor = await service.ensureSession({ presetId: 'werden-supervisor', topicId })
  const finish = Promise.withResolvers<void>()
  const secret = 'fixture-private-value'
  const run = vi.fn(async (_req: StartRun, emit: RuntimeHandler) => {
    emit({ stream: 'stdout', kind: 'progress', text: 'Comparing tables.' })
    emit({ stream: 'stderr', kind: 'stderr', text: `Authorization: Bearer ${secret}` })
    await finish.promise
    return { summary: 'Table headings match.', tokensIn: 18, tokensOut: 5 }
  })
  service.delegation.register({ id: 'codex', probe: ready, run })
  const waiting = await service.delegation.start({ agentId: member.id, objectId, task, parentSessionId: supervisor.sessionId })
  expect(service.ws.runs.get(waiting.runId)).toMatchObject({ status: 'waiting_approval', agentRevision: member.revision, runtime: 'codex', objectId })
  expect(run).not.toHaveBeenCalled()
  service.ws.agents.save({ ...member, systemPrompt: 'A later instruction.' }, member.revision)
  try {
    expect(await service.delegation.approve(waiting.runId)).toMatchObject({ status: 'running' })
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
    expect(run.mock.calls[0]?.[0]).toMatchObject({ objectId, task, systemPrompt: expect.stringContaining(member.systemPrompt) })
    expect(run.mock.calls[0]?.[0].systemPrompt).not.toContain('A later instruction.')
  } finally { finish.resolve() }
  await vi.waitFor(() => expect(service.ws.runs.get(waiting.runId)).toMatchObject({ status: 'completed', summary: 'Table headings match.', tokensIn: 18, tokensOut: 5 }))
  const logs = await service.delegation.logs(waiting.runId)
  expect(logs).toEqual([
    expect.objectContaining({ stream: 'stdout', kind: 'progress', text: 'Comparing tables.' }),
    expect.objectContaining({ stream: 'stderr', kind: 'stderr' }),
  ])
  expect(JSON.stringify(logs)).not.toContain(secret)
  await service.drain()
  expect(prompt.mock.calls.map(([req]) => req)).toEqual([expect.objectContaining({ sessionId: supervisor.sessionId, mode: 'steer', content: [expect.objectContaining({ text: expect.stringContaining('Table headings match.') })] })])
})

it.each(['cancel', 'dispose'] as const)('%s aborts the active adapter and leaves a terminal run', async action => {
  const member = externalMember()
  const run = vi.fn(async ({ signal }: StartRun) => {
    if (!signal) throw new Error('Adapter needs the run cancellation signal')
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
    signal.throwIfAborted()
    return { summary: 'Unexpected completion' }
  })
  service.delegation.register({ id: 'codex', probe: ready, run })
  const waiting = await service.delegation.start({ agentId: member.id, objectId, task })
  await service.delegation.approve(waiting.runId)
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
  if (action === 'dispose') await service.dispose()
  else await service.delegation.cancel(waiting.runId)
  expect(run.mock.calls[0]?.[0].signal?.aborted).toBe(true)
  expect(service.ws.runs.get(waiting.runId)).toMatchObject({ status: 'interrupted', endedAt: expect.any(String) })
})

it('can cancel an approval request before the adapter is launched', async () => {
  const member = externalMember()
  const run = vi.fn(async () => ({ summary: 'Unexpected launch' }))
  service.delegation.register({ id: 'codex', probe: ready, run })
  const waiting = await service.delegation.start({ agentId: member.id, objectId, task })
  await service.delegation.cancel(waiting.runId)
  expect(service.ws.runs.get(waiting.runId)?.status).toBe('interrupted')
  await expect(async () => service.delegation.approve(waiting.runId)).rejects.toThrow()
  expect(run).not.toHaveBeenCalled()
})

it('requires an active object and checks the supplied parent and topic before admitting the run', async () => {
  const member = externalMember()
  const run = vi.fn(async () => ({ summary: 'Unexpected launch' }))
  service.delegation.register({ id: 'codex', probe: ready, run })
  const other = 'other-topic'
  service.ws.upsertTopic({ id: other, title: 'Other', slug: other, phase: 'surveying', updatedAt: 1 })
  const foreign = await service.ensureSession({ presetId: 'werden-supervisor', topicId: other })
  const specialist = await service.ensureSession({ presetId: 'werden-experiment', topicId })
  const pending = service.ws.bindSession({ sessionId: 'pending-supervisor', topicId, presetId: 'werden-supervisor', title: 'Pending', state: 'pending' })
  const request = { agentId: member.id, task, objectId }
  for (const bad of [
    { ...request, objectId: undefined }, { ...request, objectId: 'unknown-object' },
    { ...request, topicId: other }, { ...request, parentSessionId: foreign.sessionId },
    { ...request, parentSessionId: specialist.sessionId }, { ...request, parentSessionId: pending.sessionId },
  ]) await expect(service.delegation.start(bad)).rejects.toThrow()
  await ctx.werdenObjects.archive(objectId, 0)
  await expect(service.delegation.start(request)).rejects.toThrow()
  expect(service.ws.runs.list(member.id)).toEqual([])
  expect(run).not.toHaveBeenCalled()
})

it('cancels a native launch before admission without prompting its child', async () => {
  const supervisor = await service.ensureSession({ presetId: 'werden-supervisor', topicId })
  const run = await service.delegation.start({ agentId:'werden-ideation', parentSessionId:supervisor.sessionId, topicId, task })
  await service.delegation.cancel(run.runId)
  await service.drain()
  expect(service.ws.runs.get(run.runId)?.status).toBe('interrupted')
  expect(prompt.mock.calls.map(([req])=>req.sessionId)).toEqual([supervisor.sessionId])
})

it('dispatches a native member into a child session and delivers the task there', async () => {
  const supervisor = await service.ensureSession({ presetId: 'werden-supervisor', topicId })
  const run = await service.delegation.start({ agentId: 'werden-ideation', parentSessionId: supervisor.sessionId, topicId, task })
  await service.drain()
  expect(run).toMatchObject({ runtime: 'dsh-native', sessionId: expect.any(String), objectId: null })
  expect(service.ws.getBinding(run.sessionId!)).toMatchObject({ parentSessionId: supervisor.sessionId, topicId, presetId: 'werden-ideation', state: 'active' })
  expect(prompt.mock.calls.map(([req]) => req.mode)).toEqual(['queue', 'inject'])
  expect(prompt.mock.calls[0]?.[0]).toMatchObject({ sessionId: run.sessionId, form: 'task' })
  expect(JSON.parse(prompt.mock.calls[0]?.[0].content[0]?.text ?? '{}')).toMatchObject({ kind: 'task', task })
  service.report(run.sessionId!, { status: 'completed', summary: 'Checked both tables.', artifacts: [] })
  await service.drain()
  expect(service.ws.runs.get(run.runId)).toMatchObject({ status: 'completed', summary: 'Checked both tables.' })
  expect(prompt.mock.calls.at(-1)?.[0]).toMatchObject({ sessionId: supervisor.sessionId, mode: 'steer', form: 'relay' })
})
