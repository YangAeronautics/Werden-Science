import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, FiberState } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import type { HostEvent } from '../src/collector.ts'
import * as plugin from '../src/index.ts'
import { TelemetryStore } from '../src/telemetry-store.ts'

const binding = (sessionId: string) => ({ sessionId, topicId: 'topic', presetId: 'werden-supervisor' })
function fixture(bindings: ReturnType<typeof binding>[] = [], history?: ReturnType<typeof vi.fn>) {
  const root = mkdtempSync(join(tmpdir(), 'werden-insights-'))
  const ctx = new Context()
  ctx.provide('werdenWorkspace', {
    pathFor: () => join(root, '.werden', 'insights'),
    listBindings: () => bindings, getBinding: (id: string) => bindings.find(b => b.sessionId === id),
    evidence: { anchor: () => undefined }, runs: { get: () => null, list: () => [] },
  } as never)
  ctx.provide('sessionController', { events: history } as never)
  return { root, ctx, path: join(root, '.werden', 'insights'), async close() {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  } }
}

function recordSession(id: string) {
  const records: HostEvent[] = []
  const session = { id, snapshotEvents: vi.fn((lo?: number, hi?: number) => records.slice(lo, hi)) }
  return {
    session, records, emit(ctx: Context, type: string, data: unknown) {
      const event: HostEvent = { seq: records.length, type, data, time: Date.now() }
      records.push(event)
      ctx.emit('session/event', session as never, event as never)
    },
  }
}

describe('@werden-science/dsh-insights', () => {
  it('installs and releases its writer lease and service on fiber disposal', async () => {
    expect('default' in plugin).toBe(false)
    expect(plugin.Config({})).toEqual({ enabled: true, analysisEnabled: false, captureEnabled: true, captureReasoning: true, toolPayloadBytes: 16384, retentionDays: 90, maxDiskMb: 512 })
    const f = fixture()
    try {
      const fiber = f.ctx.plugin(plugin)
      await fiber.await()
      expect(fiber.state).toBe(FiberState.ACTIVE)
      expect(f.ctx.get('werdenInsights')?.listTraces()).toEqual([])
      expect(f.ctx.get('werdenInsights')?.contributionTurns(10)).toEqual({ rows: [], truncated: false })
      expect(f.ctx.get('werdenInsights')?.analysisEnabled).toBe(false)
      await expect(f.ctx.get('werdenInsights')?.review('macro')).resolves.toEqual({ state: 'disabled' })
      expect(existsSync(join(f.path, 'telemetry.db'))).toBe(true)
      expect(() => new TelemetryStore(f.path)).toThrow()
      await fiber.dispose()
      expect(fiber.state).toBe(FiberState.DISPOSED)
      expect(f.ctx.get('werdenInsights')).toBeUndefined()
      const reopened = new TelemetryStore(f.path)
      reopened.close()
    } finally { await f.close() }
  })

  it('persists effective overrides and skips paused, purge-era, and unseen cold history across reloads', async () => {
    const history = vi.fn(async () => ({ cursor: 1, hasMore: false, records: [] }))
    const f = fixture([binding('science'), binding('old-cold')], history)
    try {
      let fiber = f.ctx.plugin(plugin, { captureEnabled: false })
      await fiber.await()
      let svc = f.ctx.werdenInsights
      const science = recordSession('science')
      const cold = recordSession('old-cold')
      const assistant = (text: string, turn: number) => ({ turn, message: { source: { kind: 'model' }, content: [{ type: 'text', text }, { type: 'reasoning', text: 'visible chain' }] } })
      const end = (turn: number) => ({ turn, reason: { kind: 'completed' } })
      const settle = () => new Promise<void>(resolve => setImmediate(() => setImmediate(resolve)))
      const emit = (type: string, data: unknown) => science.emit(f.ctx, type, data)
      expect(svc.settings).toMatchObject({ enabled: true, captureEnabled: false })
      const original = svc.settings
      expect(() => svc.updateSettings({ enabled: false } as never)).toThrowError(expect.objectContaining({ code: 'INSIGHTS_INVALID_SETTINGS' }))
      expect(() => svc.updateSettings({ retentionDays: 0 })).toThrowError(expect.objectContaining({ code: 'INSIGHTS_INVALID_SETTINGS' }))
      expect(svc.settings).toBe(original)
      emit('turn/start', { turn: 1 }); emit('assistant/message', assistant('paused text', 1))
      expect(svc.updateSettings({ captureEnabled: true, toolPayloadBytes: 1024, captureReasoning: false })).toMatchObject({ captureEnabled: true })
      emit('turn/end', end(1))
      emit('turn/start', { turn: 2 }); emit('assistant/message', assistant('captured safe output', 2))
      emit('tool/call', { turn: 2, callId: 'call', name: 'search', arguments: JSON.stringify({ text: 'x'.repeat(4500) }) })
      emit('turn/end', end(2)); await settle()
      expect(svc.listTraces()).toHaveLength(1)
      const traceId = svc.listTraces()[0]!.traceId
      const trace = svc.getTrace(traceId)!
      expect(trace.steps.map(step => step.kind)).toEqual(['turn_start', 'assistant_text', 'tool_call', 'turn_end'])
      expect(typeof trace.steps[2]?.payload).toBe('string')
      expect(Buffer.byteLength(trace.steps[2]!.payload as string)).toBeLessThanOrEqual(1024)
      expect(svc.pinTrace(traceId, true)).toBe(true)
      svc.updateSettings({ captureEnabled: false, retentionDays: 7 })
      expect(svc.getTrace(traceId)?.steps).toEqual(trace.steps)
      expect(svc.contributionTurns(10).rows).toEqual([expect.objectContaining({
        sessionId: 'science', turn: 2, status: 'completed', model: null, tokensIn: null, tokensOut: null,
      })])
      svc.updateSettings({ captureEnabled: true })
      emit('turn/start', { turn: 3 }); emit('assistant/message', assistant('pre-purge turn', 3))
      expect(svc.clearTraces()).toEqual({ deleted: 1 })
      emit('turn/end', end(3)); await settle()
      expect(svc.listTraces()).toEqual([])
      expect(svc.contributionTurns(10)).toEqual({ rows: [], truncated: false })
      await fiber.dispose()
      fiber = f.ctx.plugin(plugin, { maxDiskMb: 12 })
      await fiber.await()
      svc = f.ctx.werdenInsights
      expect(svc.settings).toEqual({ enabled: true, captureEnabled: true, captureReasoning: false, toolPayloadBytes: 1024, retentionDays: 7, maxDiskMb: 12 })
      cold.emit(f.ctx, 'turn/end', end(10))
      emit('turn/start', { turn: 4 }); emit('assistant/message', assistant('new turn after reload', 4)); emit('turn/end', end(4))
      await settle()
      expect(history).not.toHaveBeenCalled()
      expect(cold.session.snapshotEvents).not.toHaveBeenCalled()
      expect(science.session.snapshotEvents.mock.calls).toEqual([[3, 7], [10, 13]])
      expect(svc.listTraces()).toHaveLength(1)
      expect(svc.listTraces({ query: 'pre-purge' })).toEqual([])
      expect(svc.listTraces({ query: 'new turn after reload' })).toHaveLength(1)
      expect(svc.contributionTurns(10).rows.map(row => row.turn)).toEqual([4])
    } finally { await f.close() }
  })

  it('reads current retention at the first janitor tick even while capture is paused', async () => {
    const f = fixture()
    const seed = new TelemetryStore(f.path)
    const input = { sessionId: 'old', topicId: 'topic', rootSessionId: 'old', presetId: 'preset', depth: 0,
      createdAt: new Date(Date.now() - 7 * 86_400_000).toISOString(), steps: [{kind:'user',payload:'old trace'}] }
    const id = seed.persist(input)
    const pinned = seed.persist({ ...input, sessionId: 'pinned' })
    seed.pinTrace(pinned, true)
    seed.close()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const fiber = f.ctx.plugin(plugin, { retentionDays: 90 })
      await fiber.await()
      const svc = f.ctx.werdenInsights
      svc.updateSettings({ retentionDays: 1, captureEnabled: false })
      expect(svc.getTrace(id)).toBeDefined()
      await vi.advanceTimersByTimeAsync(30_000)
      expect(svc.getTrace(id)).toBeUndefined()
      expect(svc.getTrace(pinned)?.pinned).toBe(true)
      await fiber.dispose()
      expect(vi.getTimerCount()).toBe(0)
    } finally { await f.close(); vi.useRealTimers() }
  })

  it('persists analysis opt-in independently of local capture', async () => {
    const f = fixture()
    try {
      const first = f.ctx.plugin(plugin)
      await first.await()
      const service = f.ctx.get('werdenInsights')!
      await expect(service.setAnalysisEnabled(true)).resolves.toBe(true)
      await expect(service.review('macro')).resolves.toEqual({ state: 'unavailable' })
      expect(service.settings.captureEnabled).toBe(true)
      await first.dispose()
      const second = f.ctx.plugin(plugin)
      await second.await()
      const restored = f.ctx.get('werdenInsights')!
      expect(restored.analysisEnabled).toBe(true)
      await expect(restored.setAnalysisEnabled(false)).resolves.toBe(false)
      await expect(restored.review('macro')).resolves.toEqual({ state: 'disabled' })
      await second.dispose()
    } finally { await f.close() }
  })

  it('does not register or open storage when disabled', async () => {
    const f = fixture()
    try {
      const fiber = f.ctx.plugin(plugin, { enabled: false })
      await fiber.await()
      expect(f.ctx.get('werdenInsights')).toBeUndefined()
      expect(existsSync(f.path)).toBe(false)
      await fiber.dispose()
    } finally { await f.close() }
  })
})
