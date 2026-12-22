import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as agents from '@werden-science/dsh-agents'
import * as knowledge from '@werden-science/dsh-knowledge'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it } from 'vitest'
import { assertCycle, knowledgeReply, runScriptedKnowledgeCycle, scriptedLlm } from '../scripted-knowledge-model.mjs'
import { CARD_SYSTEM } from '../../packages/global/knowledge/src/card-extractor.ts'
import { DISTILL_SYSTEM } from '../../packages/global/knowledge/src/thread-distiller.ts'
import { CHECK_SYSTEM } from '../../packages/global/knowledge/src/adversarial-checker.ts'

async function mount(llm: ReturnType<typeof scriptedLlm>) {
  const root = mkdtempSync(join(tmpdir(), 'werden-knowledge-script-'))
  const ctx = new Context()
  ctx.provide('workspaceRegistry', { create: async () => ({ id: 'script-ws' }) } as never)
  ctx.provide('sessionController', {
    create: async (r: unknown) => r, state: async () => ({ running: false }), prompt: async () => ({ accepted: true }), cancel: async () => ({ ok: true }),
    events: async () => ({ records: [], hasMore: false }),
    modelCatalog: async () => ({ default: { provider: 'scripted', model: 'host-default' }, routableProviders: ['scripted'], groups: [], failures: [] }),
  } as never)
  ctx.provide('llm', llm.runtime as never)
  await ctx.plugin(workspace, { dataRoot: root }).await()
  await ctx.plugin(agents).await()
  await ctx.plugin(knowledge, { distillDelayMs: 0 }).await()
  await new Promise(resolve => setTimeout(resolve, 5))
  return { ctx, close: async () => { await ctx.fiber.dispose(); rmSync(root, { recursive: true, force: true }) } }
}

describe('scripted knowledge model wire', () => {
  it('answers each of the plugin prompts and refuses anything else', () => {
    const card = JSON.parse(knowledgeReply(CARD_SYSTEM, '论文标题：Few Step Guidance\n[#0 p1] a\n[#1 p2] b\n[#2 p3] c'))
    expect(card).toMatchObject({ anchors: [0, 1], negativeFindings: ['少于 20 步时没有收益'] })
    expect(() => knowledgeReply(CARD_SYSTEM, '论文标题：X\n[#0 p1] only one')).toThrow(/fewer than two anchors/)
    expect(() => knowledgeReply(DISTILL_SYSTEM, '[卡片 0] Unrelated（阅读深度 full）')).toThrow(/expected cards/)
    expect(JSON.parse(knowledgeReply(CHECK_SYSTEM, '片段：\n[0] nothing here'))).toEqual({ verdicts: [] })
    expect(() => knowledgeReply('other system', '')).toThrow(/Unexpected knowledge prompt/)
  })

  it('runs the full offline cycle through the real plugin, including one rate-limited retry', async () => {
    const llm = scriptedLlm({ rateLimitFirst: true })
    const { ctx, close } = await mount(llm)
    try {
      const result = await runScriptedKnowledgeCycle(ctx)
      expect(() => assertCycle(result)).not.toThrow()
      expect(llm.calls.every(c => c.purpose === 'werden-knowledge')).toBe(true)
      expect(llm.calls[0]).toMatchObject({ model: 'host-default', reasoningEffort: 'minimal' })
    } finally { await close() }
  })

  it('degrades every paper with the exact reason when the host has no credential', async () => {
    const { ctx, close } = await mount(scriptedLlm({ failWith: 'MISSING_CREDENTIAL' }))
    try {
      const result = await runScriptedKnowledgeCycle(ctx)
      expect(result.statuses).toEqual(['degraded', 'degraded', 'degraded'])
      expect(() => assertCycle(result)).toThrow()
      // No insights means the session index stays empty: zero injected context.
      expect(result).toMatchObject({ index: '', insights: [], distill: null, summary: { cardCount: 0, insightCount: 0, degradedReason: 'MISSING_CREDENTIAL' } })
    } finally { await close() }
  })
})
