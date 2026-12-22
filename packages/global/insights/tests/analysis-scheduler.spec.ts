import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { TelemetryStore } from '../src/telemetry-store.ts'
import { createAnalysisScheduler } from '../src/analysis/scheduler.ts'

const model = { provider: 'scripted', model: 'offline' }
function fixture() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'werden-native-analysis-')))
  const store = new TelemetryStore(root)
  const traceId = store.persist({ sessionId: 'root', rootSessionId: 'root', topicId: 'topic', depth: 0, presetId: 'research',
    steps: [{ kind: 'assistant_text', summary: 'private research phrase' }, { kind: 'reasoning', publicReasoning: 'reasoning must not be sent' },
      { kind: 'tool_result', toolName: 'search', status: 'error', errorCode: 'INVALID_ARGS' }], activityScore: 7,
  })
  return { traceId, store, close() { store.close(); rmSync(root, { recursive: true, force: true }) } }
}
const source = { enabled: () => true, idle: async () => true, dailyLimit: 12, idleMs: 180000, cooldownMs: 600000 }

describe('analysis scheduler', () => {
  it('admits four evidence-backed variants and omits research and reasoning from macro packets', async () => {
    const f = fixture()
    const run = vi.fn(async (_persona: string, prompt: string) => {
      expect(prompt).not.toContain('private research phrase')
      expect(prompt).not.toContain('reasoning must not be sent')
      expect(JSON.parse(prompt)).toMatchObject({ scope: 'macro', metrics: { traces: 1 } })
      return { tokenCost: 5, text: JSON.stringify(['skill','preset','tool','plugin_design'].map(targetKind => ({ targetKind,
        targetKey: `${targetKind}-search`, actionKind: 'improve', title: 'Improve matching', summary: 'Add clearer instructions.',
        rationale: 'Observed a valid tool error', confidence: 0.91, evidence: [{ traceId: f.traceId, stepNo: 3 }],
      }))) }
    })
    const scheduler = createAnalysisScheduler(f.store, { route: async () => model, run }, source)
    try {
      expect(await scheduler.run('macro')).toEqual({ state: 'completed', accepted: 4 })
      expect(run).toHaveBeenCalledOnce()
      expect(scheduler.ledger.listSuggestions()).toHaveLength(4)
      expect(f.store.clearTraces()).toEqual({ deleted: 1 })
      expect(scheduler.ledger.listSuggestions()).toEqual([])
      expect(scheduler.ledger.getDailyBudget().calls).toBe(1)
    } finally { await scheduler.dispose(); f.close() }
  })

  it('refuses busy or disabled work and interrupts a review on new activity', async () => {
    const f = fixture()
    const run = vi.fn((_persona: string, _prompt: string, signal: AbortSignal) => new Promise<{text:string}>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }))
    let enabled = false
    let idle = false
    const scheduler = createAnalysisScheduler(f.store, { route: async () => model, run }, { ...source, enabled: () => enabled, idle: async () => idle })
    try {
      await expect(scheduler.run('micro', 'root')).resolves.toEqual({ state: 'disabled' })
      enabled = true
      await expect(scheduler.run('micro', 'root')).resolves.toEqual({ state: 'busy' })
      idle = true
      const review = scheduler.run('micro', 'root')
      await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
      await expect(scheduler.run('macro')).resolves.toEqual({ state: 'busy' })
      scheduler.note('root', true)
      await expect(review).resolves.toEqual({ state: 'interrupted' })
      expect(scheduler.ledger.getReviewState('root').consecutiveFailures).toBe(0)
    } finally { await scheduler.dispose(); f.close() }
  })
})
