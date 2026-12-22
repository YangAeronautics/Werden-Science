import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { apply as workspace, type WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import { computeDossierMetrics, type ContributionSource } from '../src/dossier-metrics.ts'

async function withWorkspace(test: (ws: WerdenWorkspaceService) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'werden-dossier-'))
  const ctx = new Context()
  const fiber = ctx.plugin(workspace, { dataRoot: root })
  try {
    await fiber.await()
    const ws = ctx.werdenWorkspace
    for (const id of ['a', 'b']) ws.upsertTopic({ id, slug: id, title: id.toUpperCase(), phase: 'ideating', updatedAt: 0 })
    ws.bindSession({ sessionId: 'parent', topicId: 'a', presetId: 'werden-supervisor', title: '调研' })
    ws.bindSession({ sessionId: 'child', topicId: 'a', presetId: 'werden-ideation', parentSessionId: 'parent', title: '构思' })
    await test(ws)
    await fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
}

const turn = {
  sessionId: 'child', turn: 1, objectId: null, startedAt: Date.now() - 2000, durationMs: 500,
  status: 'completed' as const, model: 'provider/model', tokensIn: 12, tokensOut: 5,
  verifiedAnchors: 3, deliverables: 1, degradedReason: null, payload: 'PRIVATE_BODY',
}

it('joins bound native turns once, preserves external tasks and attributes a shared object only to its session topic', () => withWorkspace(async ws => {
  const object = await ws.createObject('idea', 'a', { title: '方法', position: { x: 8, y: 10 } })
  ws.shareObject('b', object.id, { x: 9, y: 7 })
  const native = ws.runs.create({ agentId: 'werden-ideation', agentRevision: 1, runtime: 'dsh-native', sessionId: 'child', objectId: object.id, summary: '形成思路' })
  ws.runs.update(native.runId, { status: 'completed', tokensIn: 120, tokensOut: 50 })
  const external = ws.runs.create({ agentId: 'worker', agentRevision: 1, runtime: 'codex', sessionId: 'child', objectId: object.id, parentRunId: native.runId, summary: '检查' })
  ws.runs.update(external.runId, { status: 'failed', tokensIn: 4 })
  ws.runs.create({ agentId: 'detached', agentRevision: 1, runtime: 'codex', objectId: object.id, summary: '独立' })
  const metrics = computeDossierMetrics(ws, { contributionTurns(limit) {
    expect(limit).toBe(5000)
    return { rows: [
      { ...turn, turn: 2, startedAt: turn.startedAt + 100, status: 'unknown', model: null, tokensIn: null, tokensOut: null, verifiedAnchors: null, deliverables: null },
      turn, turn, { ...turn, sessionId: 'unmanaged', model: 'PRIVATE_MODEL' },
    ], truncated: false }
  } })
  expect(metrics).toMatchObject({ totalRuns: 4, totalTokens: 21, verifiedAnchorCount: 3, deliverableCount: 1, topicCount: 2, ledger: { degraded: false, truncated: false } })
  expect(metrics.dailyActivity.reduce((n, day) => n + day.count, 0)).toBe(4)
  const byId = new Map(metrics.ledger.rows.map(row => [row.id, row]))
  expect(byId.has(`run:${native.runId}`)).toBe(false)
  expect(byId.get('turn:child:1')).toMatchObject({ topicTitle: 'A', objectTitle: '方法', agentId: 'werden-ideation', parentAgentId: 'werden-supervisor', model: 'provider/model', costCny: null, ttftMs: null, tokensPerSecond: null })
  expect(byId.get('turn:child:2')).toMatchObject({ parentAgentId: null, status: 'unknown', tokensIn: null, verifiedAnchors: null })
  expect(byId.get(`run:${external.runId}`)).toMatchObject({ status: 'failed', agentId: 'worker', parentAgentId: 'werden-ideation', sessionId: 'child', topicId: 'a' })
  expect(metrics.ledger.rows.find(row => row.agentId === 'detached')).toMatchObject({ topicId: null, sessionId: null })
  expect(JSON.stringify(metrics)).not.toContain('PRIVATE')
}))

it('distinguishes empty, missing, paused, failed and truncated data without leaking errors or dropping cancellation', () => withWorkspace(async ws => {
  const source: ContributionSource = { contributionTurns: () => ({ rows: [], truncated: false }) }
  expect(computeDossierMetrics(ws, source)).toMatchObject({ totalRuns: 0, totalTokens: null, ledger: { rows: [], degraded: false, reason: null } })
  expect(computeDossierMetrics(ws).ledger).toMatchObject({ rows: [], degraded: true })
  expect(computeDossierMetrics(ws, { ...source, settings: { captureEnabled: false, retentionDays: 30 } }).ledger.reason).toContain('暂停')
  const broken = computeDossierMetrics(ws, { contributionTurns() { throw new Error('PRIVATE_ERROR') } })
  expect(broken.ledger.degraded).toBe(true)
  expect(JSON.stringify(broken)).not.toContain('PRIVATE')
  const aborted = Object.assign(new Error('cancelled'), { name: 'AbortError' })
  expect(() => computeDossierMetrics(ws, { contributionTurns() { throw aborted } })).toThrow(aborted)
  ws.runs.create({ agentId: 'external', agentRevision: 1, runtime: 'codex', summary: '检查' })
  const bounded = computeDossierMetrics(ws, { contributionTurns: () => ({ rows: Array.from({ length: 5000 }, (_, i) => ({ ...turn, turn: i + 1, startedAt: turn.startedAt - i })), truncated: false }) })
  expect(bounded.ledger).toMatchObject({ truncated: true, degraded: true })
  expect(bounded.ledger.rows).toHaveLength(5000)
  expect(bounded.ledger.rows.at(-1)?.id).toBe('turn:child:4999')
}))
