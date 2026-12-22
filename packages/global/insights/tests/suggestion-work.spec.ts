import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspacePlugin from '@werden-science/dsh-workspace'
import { describe, expect, it, vi } from 'vitest'
import { TelemetryStore } from '../src/telemetry-store.ts'
import { createSuggestionWork } from '../src/analysis/suggestion-work.ts'

const name = 'evidence-review'
const content = `---\nname: ${name}\ndescription: Review verified evidence\n---\n\nVerify all references. Clearly report missing evidence and limitations.\n`

describe('persisted preparation and guarded adoption', () => {
  it('requires a measured passing pair and rolls back a manually confirmed workspace-only adoption', async () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'werden-suggestion-work-')))
    const ctx = new Context()
    const workspace = ctx.plugin(workspacePlugin, { dataRoot: root })
    await workspace.await()
    const ws = ctx.werdenWorkspace
    const store = new TelemetryStore(ws.pathFor('insightsRoot'))
    const traceId = store.persist({ sessionId: 'ses', rootSessionId: 'ses', depth: 0, topicId: 'topic', presetId: 'werden-supervisor',
      steps: [{ kind: 'tool_result', toolName: 'search', errorCode: 'INVALID_ARGS' }],
    })
    const ledger = store.analysis()
    const started = ledger.beginReview({ scopeKind: 'macro', model: 'scripted', dailyLimit: 12, windows: [{ traceId, afterStep: 0, throughStep: 1 }] })
    if (!started.ok) throw new Error(started.reason)
    const s = ledger.completeReview(started.review.reviewId, [{ targetKind: 'skill', targetKey: name, actionKind: 'create',
      title: 'Clarify evidence requirements', summary: 'Make missing evidence explicit.', rationale: 'The captured step indicates invalid reference arguments.',
      confidence: 0.91, evidence: [{ traceId, stepNo: 1 }],
    }])?.accepted[0]
    expect(s).toBeDefined()
    const id = s!.suggestionId
    const texts = [JSON.stringify({ draft: { kind: 'skill', name, content }, fixture: { task: 'Verify a source', context: '', must: ['State missing evidence'], should: [], requiresVision: false } }),
      'baseline plan', 'candidate plan', '{"must":[false],"should":[]}', '{"must":[true],"should":[]}']
    const runner = { route: async () => ({ provider: 'test', model: 'test' }), run: vi.fn(async () => ({ text: texts.shift() ?? '' })) } as unknown as Parameters<typeof createSuggestionWork>[2]
    const work = createSuggestionWork(store, ws, runner, () => true)
    try {
      expect(work.adopt(id)).toEqual({ state: 'unavailable' })
      await expect(work.prepare(id)).resolves.toMatchObject({ state: 'in_review', backtest: { status: 'complete', means: { delta: 1 } } })
      expect(work.adopt(id)).toEqual({ state: 'adopted' })
      expect(readFileSync(join(ws.pathFor('skillsRoot'), name, 'SKILL.md'), 'utf8')).toBe(content)
      expect(work.rollback(id)).toEqual({ state: 'rolled_back' })
      expect(() => readFileSync(join(ws.pathFor('skillsRoot'), name, 'SKILL.md'))).toThrow()
      expect(ledger.getWork(id)?.rolledBack).toBe(true)
    } finally { await work.dispose(); store.close(); await ctx.fiber.dispose(); rmSync(root, { recursive: true, force: true }) }
  })
})
