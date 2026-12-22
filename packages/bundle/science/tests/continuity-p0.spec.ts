import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import * as bridge from '@werden-science/dsh-bridge'
import type { ContinuityClue, SessionContextBinding } from '@werden-science/dsh-contracts'
import { expect, it, vi } from 'vitest'

// Only substitute the outside DSH services and the model. All durable rows must come from plugins.
const presetId = 'werden-supervisor'
const spoken = '我的课题背景是传感器测量噪声，研究目标是降低传感器漂移。'
const decision = '我们决定改为采用第二套算法，以减少漂移。'
const background = '课题围绕传感器稳定性展开。'
const candidate = '研究者拟调整算法，待核实。'
const wait = { timeout: 5000 }

async function fixture(dataRoot: string, calls: string[]) {
  const ctx = new Context()
  const records = new Map<string, object[]>()
  const events = vi.fn(async ({ address, throughSeq }: { address: {sessionId: string}; throughSeq: number }) => ({
    records: records.get(`${address.sessionId}:${throughSeq}`) ?? [], hasMore: false,
  }))
  const sessionController = {
    events, state: async () => ({ running: false }),
    modelCatalog: async () => ({ default: { provider: 'test', model: 'test' } }),
  }
  const llm = {
    async prepareCall(config: unknown) {
      return { config, async *stream(request: { messages: unknown }) {
        const prompt = JSON.stringify(request.messages)
        calls.push(prompt)
        const summary = prompt.includes('第二套算法') ? candidate : background
        yield { type: 'text-delta', index: 0, text: JSON.stringify({ summary }) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      } }
    },
  }
  const noop = () => () => undefined
  try {
    for (const [key, value] of Object.entries({
      sessionController, llm, agents: { list: () => [] }, workspaceRegistry: { create: async () => ({ id: 'ws' }) },
      webServer: { register: noop }, connection: { fetch: { register: noop } },
    })) ctx.provide(key as never, value as never)
    await ctx.plugin(workspace, { dataRoot }).await()
    await ctx.plugin(agents).await()
    await ctx.plugin(bridge).await()
  } catch (error) { await ctx.fiber.dispose(); throw error }
  const ws = ctx.werdenWorkspace
  const contributor = ctx.werdenAgents.listContextContributors().find(c => c.id === 'continuity')!
  function bind(topicId: string, sessionId: string) {
    if (!ws.snapshot(topicId).topics.length) ws.upsertTopic({ id: topicId, slug: topicId, title: topicId, phase: 'surveying', updatedAt: 1 })
    const binding = { topicId, sessionId, presetId }
    ws.bindSession({ ...binding, title: sessionId, state: 'active' })
    ws.activateBinding(sessionId)
    return binding
  }
  async function turn(sessionId: string, turn: number, text: string) {
    const seq = turn * 3
    const rows = [
      { type: 'turn/start', seq: seq - 2, data: { turn } },
      { type: 'user/message', seq: seq - 1, data: { turn, source: { kind: 'user' }, content: [{ type: 'text', text }] } },
      { type: 'turn/end', seq, data: { turn, reason: { kind: 'completed' } } },
    ]
    records.set(`${sessionId}:${seq}`, rows.map(event => ({ event })))
    for (const row of rows) ctx.emit('session/event' as never, { id: sessionId } as never, row as never)
    await vi.waitFor(() => {
      const source = ws.eventsSince(0).findLast(e => e.type === 'session-message' && e.payload.sessionId === sessionId && e.payload.hostSeq === seq)
      expect(source).toBeDefined()
      expect(ws.continuityCapture.cursor()).toBeGreaterThanOrEqual(source!.seq)
    }, wait)
  }
  async function tool<T>(binding: SessionContextBinding, suffix: string, args: object = {}) {
    const definition = contributor.tools(binding).find(t => t.name === `werden_continuity_${suffix}`)!
    return await definition.execute(args as never, { agent: { id: binding.sessionId }, signal: new AbortController().signal } as never) as T
  }
  const read = (binding: SessionContextBinding) => tool<{ clues: ContinuityClue[]; background: string }>(binding, 'read')
  return { ws, contributor, bind, turn, tool, read, events, dispose: () => ctx.fiber.dispose() }
}

it('recovers a spoken lead once across supervisors, never treating conversation as approval or version evidence', async () => {
  const root = mkdtempSync(join(tmpdir(), 'p0-conversation-'))
  const calls: string[] = []
  let clue: ContinuityClue
  try {
    const first = await fixture(root, calls)
    try {
      const { ws, bind, turn, read } = first
      const alpha = bind('alpha', 'original'), beta = bind('beta', 'other')
      await turn(beta.sessionId, 1, '早上好，谢谢。')
      expect(calls).toHaveLength(0)
      await turn(alpha.sessionId, 1, spoken)
      await vi.waitFor(() => expect(ws.continuityCapture.read('alpha').background).toMatchObject({ summary: background, provisional: true }), wait)
      await turn(alpha.sessionId, 2, decision)
      const details = await read(alpha)
      expect(details.background).toContain(background)
      expect(details.clues).toHaveLength(1)
      clue = details.clues[0]!
      expect(clue).toMatchObject({ sessionId: 'original', hostSeq: 6, summary: candidate })
      expect(ws.eventsSince(clue.sourceSeq - 1, 1)[0]).toMatchObject({ seq: clue.sourceSeq, type: 'session-message',
        payload: { eventType: 'turn/end', sessionId: 'original', hostSeq: 6 } })
      expect(ws.continuityReview.list('alpha')).toHaveLength(0)
      expect((await read(beta)).clues).toHaveLength(0)
      expect(JSON.stringify(await read(beta))).not.toContain(background)
      expect(calls.filter(p => p.includes('第二套算法'))).toHaveLength(1)
      await turn(alpha.sessionId, 2, decision)
      expect((await read(alpha)).clues).toEqual([clue])
      expect(calls).toHaveLength(2)
      const persisted = JSON.stringify([ws.eventsSince(0), ws.continuityCapture.read('alpha')])
      for (const raw of [spoken, decision]) expect(persisted).not.toContain(raw)
      ws.archiveBinding(alpha.sessionId, ws.getBinding(alpha.sessionId)!.revision!)
    } finally { await first.dispose() }

    const second = await fixture(root, calls)
    try {
      const { ws, bind, read, contributor, tool } = second
      const fresh = bind('alpha', 'resumed'), other = { topicId: 'beta', sessionId: 'other', presetId }
      await vi.waitFor(() => expect(ws.continuityCapture.cursor()).toBeGreaterThanOrEqual(clue.sourceSeq), wait)
      expect((await read(fresh)).clues).toEqual([clue])
      expect(await contributor.render(fresh)).toContain(candidate)
      expect(await contributor.render(other)).not.toContain(candidate)
      expect(calls).toHaveLength(2)
      expect(second.events).not.toHaveBeenCalled()
      await second.turn(other.sessionId, 2, decision)
      const betaLead = (await read(other)).clues[0]!
      expect(betaLead.clueId).not.toBe(clue.clueId)
      await tool(other, 'dismiss', { clueId: betaLead.clueId, expectedRevision: betaLead.revision })
      expect((await read(other)).clues).toHaveLength(0)
      expect((await read(fresh)).clues).toEqual([clue])
      ws.questionCanvas.upsertQuestion({ id: 'q1', topicId: 'alpha', code: 'Q1', title: '降低漂移？', focusTier: 'active',
        what: '测量漂移', why: '稳定性', how: '复测', progress: '基线' })
      const source = ws.continuityReview.sources('alpha', 10).find(s => s.refs.some(r => r.kind === 'question' && r.questionId === 'q1'))!
      const input = { kind: 'decision', title: '复测方案', before: '基线', after: '对照测试', rationale: '检查复现性',
        next: '采集对照样本', refs: source.refs, sourceSeqs: [source.seq], clueId: clue.clueId }
      expect(() => ws.continuityReview.propose({ ...input, kind: 'decision', topicId: 'alpha', sourceSessionId: 'resumed',
        sourceSeqs: [clue.sourceSeq], opId: 'bad' })).toThrow()
      expect((await read(fresh)).clues).toEqual([clue])
      expect(ws.continuityReview.list('alpha')).toHaveLength(0)
      for (const decision of ['reject', 'approve'] as const) {
        const { clueId, ...base } = input
        const args = { ...base, opId: `propose-${decision}`, ...(decision === 'reject' ? { clueId } : {}) }
        const item = await tool<{ confirmationId: string; revision: number }>(fresh, 'propose', args)
        expect(item).toMatchObject({ status: 'pending_confirmation' })
        expect((await read(fresh)).clues).toHaveLength(0)
        expect(await contributor.render(fresh)).not.toContain(input.next)
        const resolution = { topicId: 'alpha', decision, confirmationId: item.confirmationId, expectedRevision: item.revision, opId: `owner-${decision}` }
        const result = ws.continuityReview.resolveOwner(resolution)
        expect(result.status).toBe(decision === 'reject' ? 'rejected' : 'confirmed')
        expect(ws.continuityReview.resolveOwner(resolution)).toEqual(result)
        if (decision === 'reject') expect(await contributor.render(fresh)).not.toContain(input.next)
      }
      expect(await contributor.render(fresh)).toContain(input.next)
      expect(await contributor.render(other)).not.toContain(input.next)
      expect(ws.continuityReview.list('beta')).toHaveLength(0)
    } finally { await second.dispose() }
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 30000)
