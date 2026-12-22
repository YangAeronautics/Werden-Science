import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it, vi } from 'vitest'
import { Orchestrator } from '../src/orchestrator.ts'
import type { ExternalTextDriver } from '../src/external-chat.ts'

it('opens a durable external session, resumes its provider thread, and cancels on disposal', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'werden-external-chat-'))
  const ctx = new Context()
  const fiber = ctx.plugin(workspace, { dataRoot })
  await fiber.await()
  const ws = ctx.werdenWorkspace
  const nativeCreate = vi.fn()
  const orch = new Orchestrator(ws, { create: nativeCreate, prompt: vi.fn(), admit: async () => 'absent', cancel: vi.fn() })
  const signal = new AbortController().signal
  const suspended = Promise.withResolvers<void>()
  const turn = vi.fn<ExternalTextDriver['turn']>(async (req, output) => {
    output.bind('provider-thread')
    if (req.providerSessionId) {
      suspended.resolve()
      await new Promise<void>(resolve => req.signal.addEventListener('abort', () => resolve(), { once: true }))
      req.signal.throwIfAborted()
    }
    output.text('第一轮')
    output.text('回答')
  })
  try {
    ws.upsertTopic({ id: 'study', title: 'Study', slug: 'study', phase: 'ideating', updatedAt: 1 })
    const source = ws.agents.clone('werden-ideation', 'external-reader', 'Reader')
    const spec = ws.agents.save({ ...source, runtime: 'codex' }, source.revision)
    const open = { presetId: spec.id, topicId: 'study' }
    await expect(orch.ensureSession(open)).rejects.toMatchObject({ code: 'EXTERNAL_RUNTIME_REQUIRED' })
    orch.externalChat.register('codex', { probe: async () => ({ available: true, degraded: false }), turn })
    const [binding, same] = await Promise.all([orch.ensureSession(open), orch.ensureSession(open)])
    expect(same.sessionId).toBe(binding.sessionId)
    expect(binding.runtime).toBe('codex')
    expect(nativeCreate).not.toHaveBeenCalled()
    const activity = vi.spyOn(ws, 'noteSessionActivity')
    await orch.externalChat.prompt(binding, spec, '问题', signal)
    await vi.waitFor(() => expect(ws.externalChat.get(binding.sessionId)?.turns.at(-1)).toMatchObject({ status: 'completed', assistantText: '第一轮回答' }))
    expect(activity.mock.calls).toEqual([[binding.sessionId], [binding.sessionId]])
    await orch.externalChat.prompt(binding, spec, '续问', signal)
    await suspended.promise
    await expect(orch.externalChat.prompt(binding, spec, '重复提问', signal)).rejects.toMatchObject({ code: 'EXTERNAL_CHAT_BUSY' })
    expect(turn.mock.calls[1]?.[0].providerSessionId).toBe('provider-thread')
    await orch.dispose()
    expect(ws.externalChat.get(binding.sessionId)?.turns.at(-1)?.status).toBe('cancelled')
    expect(activity.mock.calls).toEqual(Array.from({ length: 4 }, () => [binding.sessionId]))
  } finally {
    await orch.dispose()
    await fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
    await ctx.fiber.dispose()
    rmSync(dataRoot, { recursive: true, force: true })
  }
})
