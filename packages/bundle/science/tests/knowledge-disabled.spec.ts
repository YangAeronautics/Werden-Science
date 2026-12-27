import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { Context } from '@deepseek-ai/cordis'
import * as agents from '@werden-science/dsh-agents'
import * as bridge from '@werden-science/dsh-bridge'
import * as knowledge from '@werden-science/dsh-knowledge'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'

/**
 * Acceptance for the independent `werden-knowledge` row (`disabled: true` in `cordis.patch.yml`):
 * the workbench, prompts and paper ingest keep working, the composer chip reads `unavailable`, and no
 * knowledge context or tool reaches a Werden session. Mounting adds them; disposing removes every trace.
 */
it('keeps the workbench running without werden-knowledge and adds or removes its session context cleanly', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-knowledge-toggle-'))
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  await listenFetchSafeServer(server)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`

  const contexts = new Map<string, () => string>()
  const tools = new Set<string>()
  const guards = new Set<(call: { name: string; arguments: unknown }) => string | undefined>()
  const session = {
    id: 's1',
    ctx: {
      on: () => () => {},
      get: () => undefined,
      tools: {
        register: (tool: { name: string }) => { tools.add(tool.name); return () => tools.delete(tool.name) },
        guard: (fn: (call: { name: string; arguments: unknown }) => string | undefined) => { guards.add(fn); return () => guards.delete(fn) },
        get: () => undefined,
      },
      skills: { register: () => () => {} },
      systemPrompt: {
        section: () => () => {},
        context: (entry: { name: string; text: () => string }) => { contexts.set(entry.name, entry.text); return () => contexts.delete(entry.name) },
      },
    } as unknown as Context,
  }
  ctx.provide('webServer', { register: (route: { handler: typeof handler }) => { handler = route.handler; return () => { handler = undefined } } } as never)
  ctx.provide('connection', { fetch: { register: () => async () => {} }, admit: () => ({ peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }) } as never)
  ctx.provide('workspaceRegistry', { create: async () => ({ id: 'knowledge-toggle-ws' }) } as never)
  ctx.provide('sessionController', {
    create: async (r: { sessionId: string }) => r,
    prompt: async () => ({ accepted: true }),
    cancel: async () => ({ ok: true }),
    state: async () => ({ running: false }),
    events: async () => ({ cursor: -1, records: [], hasMore: false }),
  } as never)
  ctx.provide('agents', { list: () => [session] } as never)
  const request = (route: string, data?: unknown) => fetch(base + route, {
    method: data === undefined ? 'GET' : 'POST',
    headers: data === undefined ? {} : { 'content-type': 'application/json' },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  })
  const knowledgeContext = () => contexts.get('werden:contrib:werden-knowledge')?.() ?? null
  const knowledgeTools = () => [...tools].filter(name => name.startsWith('werden_knowledge_')).sort()

  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    await ctx.plugin(bridge).await()
    const ws = ctx.werdenWorkspace
    // The literature row stays on; only the knowledge row is toggled.
    const literatureOff = ctx.werdenAgents.registerSpecialistDomain({ presetId: 'werden-literature', nodeKind: 'survey', promptSection: 'literature ready', skills: [], tools: [] })
    ws.upsertTopic({ id: 't1', slug: 'guidance', title: '扩散引导', phase: 'surveying', updatedAt: Date.now() })
    ws.bindSession({ sessionId: 's1', topicId: 't1', presetId: 'werden-literature', title: '文献', state: 'active' })
    ;(ctx as unknown as { emit(ev: string, payload: unknown): void }).emit('agent/created', { agent: session })

    // 1. Row disabled: the workbench, the prompt and the session switch keep working with honest unavailability.
    expect((await request('snapshot')).status).toBe(200)
    expect((await request('sessions/s1/prompt', { text: '你好', domainKnowledge: true })).status).toBe(200)
    expect(await (await request('knowledge/summary?topicId=t1')).json()).toMatchObject({ summary: { ready: false, degradedReason: 'KNOWLEDGE_DISABLED' } })
    expect((await request('knowledge/insights?topicId=t1')).status).toBe(503)
    expect(knowledgeContext()).toBeNull()
    expect(knowledgeTools()).toEqual([])
    // Paper ingest runs the optional stage as a probe and records it as skipped, never failed.
    ws.materialIngest.enqueue({ sourceId: 'p', sourceKind: 'paper', title: 'p', blobSha256: 'c'.repeat(64), fileExt: '.pdf', byteSize: 1 })
    ws.materialIngest.claim(); ws.materialIngest.stageDone('p', 'parsing', { parseId: 'v1' })
    ws.materialIngest.claim(); ws.materialIngest.stageDone('p', 'deriving')
    ws.materialIngest.claim(); ws.materialIngest.stageDone('p', 'embedding')
    expect(ws.materialIngest.claim()).toMatchObject({ stage: 'condensing' })
    ws.materialIngest.stageDone('p', 'condensing', { condenseStatus: 'skipped', condenseReason: 'KNOWLEDGE_DISABLED' })
    expect(ws.materialIngest.list()[0]).toMatchObject({ stage: 'ready', condenseStatus: 'skipped' })

    // 2. Hot-enable: the contributor reaches the live session. No insights yet means zero injected text.
    const fiber = ctx.plugin(knowledge, { distillDelayMs: 0 })
    await fiber.await()
    expect(knowledgeTools()).toEqual(['werden_knowledge_distill', 'werden_knowledge_inspect', 'werden_knowledge_record_dead_end', 'werden_knowledge_search', 'werden_knowledge_threads'])
    expect(knowledgeContext()).toBe('')
    expect(await (await request('knowledge/summary?topicId=t1')).json()).toMatchObject({ summary: { ready: true, cardCount: 0, degradedReason: 'KNOWLEDGE_LLM_UNAVAILABLE' } })
    ws.knowledge.createInsight({ topicId: 't1', kind: 'dead_end', confidence: 0.6, actor: 'user', draft: {
      statement: '20 步以下加大引导无效', scope: 'ImageNet 64', revivalCondition: '步数蒸馏成熟后', implies: [],
      searchHooks: { keywords: [], subClaims: [], negations: [] }, counterEvidenceStatus: { state: 'not-searched', scope: '本地实验', checkedAt: 1 },
    } })
    expect(knowledgeContext()).toContain('20 步以下加大引导无效')
    // The composer chip turns this session off: context drops to nothing and the tools refuse politely.
    expect((await request('sessions/s1/prompt', { text: '继续', domainKnowledge: false })).status).toBe(200)
    expect(knowledgeContext()).toBe('')
    expect([...guards].map(guard => guard({ name: 'werden_knowledge_search', arguments: {} })).find(Boolean)).toContain('CONTEXT_FEATURE_DISABLED')

    // 3. Dispose: no residual context, tools, guards on knowledge tools, or services.
    await fiber.dispose()
    expect(knowledgeContext()).toBeNull()
    expect(knowledgeTools()).toEqual([])
    expect([...guards].map(guard => guard({ name: 'werden_knowledge_search', arguments: {} })).find(Boolean)).toBeUndefined()
    expect(ctx.get('werdenKnowledge')).toBeUndefined()
    expect(ctx.get('werdenKnowledgeIngest')).toBeUndefined()
    expect((await request('knowledge/insights?topicId=t1')).status).toBe(503)
    expect((await request('snapshot')).status).toBe(200)
    expect(ws.eventsSince(0, 500).filter(e => e.type === 'agent-decoration-failed' || e.type === 'context-contributor-failed')).toEqual([])
    literatureOff()
  } finally {
    await ctx.fiber.dispose()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(root, { recursive: true, force: true })
  }
})
