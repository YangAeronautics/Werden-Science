import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it, vi } from 'vitest'
import * as bridge from '../src/index.ts'
import { parseReviewAction, validateKnowledgeModel } from '../src/knowledge.ts'

const catalog = {
  default: { provider: 'deepseek', model: 'deepseek-chat' },
  routableProviders: ['deepseek'],
  groups: [{ id: 'deepseek', name: 'DeepSeek', models: [
    { id: 'deepseek-chat', name: 'Chat', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } },
    { id: 'deepseek-lite', name: 'Lite' },
  ] }, { id: 'offline', name: 'Offline', models: [{ id: 'm', name: 'M' }] }],
  failures: [],
}

describe('knowledge route parsing', () => {
  it('accepts only well-formed review actions', () => {
    expect(parseReviewAction({ action: 'accept', expectedRevision: 1 })).toEqual({ action: { action: 'accept' }, expectedRevision: 1 })
    expect(parseReviewAction({ action: 'edit', statement: '新表述', note: '收窄', expectedRevision: 2 })).toEqual({ action: { action: 'edit', statement: '新表述', note: '收窄' }, expectedRevision: 2 })
    for (const bad of [
      { action: 'accept' }, { action: 'accept', expectedRevision: 0 }, { action: 'accept', expectedRevision: 1, note: 'x' },
      { action: 'edit', expectedRevision: 1 }, { action: 'edit', expectedRevision: 1, statement: 'x'.repeat(601) }, { action: 'promote', expectedRevision: 1 },
    ]) expect(() => parseReviewAction(bad)).toThrow(expect.objectContaining({ status: 400 }))
  })

  it('validates knowledge model picks against the routable catalog', async () => {
    const read = async () => catalog
    await expect(validateKnowledgeModel(null, undefined)).resolves.toBeNull()
    await expect(validateKnowledgeModel({ provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'low' }, read)).resolves.toEqual({ provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'low' })
    await expect(validateKnowledgeModel({ provider: 'deepseek', model: 'deepseek-lite', reasoningEffort: '' }, read)).resolves.toEqual({ provider: 'deepseek', model: 'deepseek-lite' })
    await expect(validateKnowledgeModel({ provider: 'deepseek', model: 'gone' }, read)).rejects.toMatchObject({ status: 422, code: 'MODEL_UNAVAILABLE' })
    await expect(validateKnowledgeModel({ provider: 'offline', model: 'm' }, read)).rejects.toMatchObject({ status: 422 })
    await expect(validateKnowledgeModel({ provider: 'deepseek', model: 'deepseek-lite', reasoningEffort: 'high' }, read)).rejects.toMatchObject({ code: 'INVALID_REASONING_EFFORT' })
    await expect(validateKnowledgeModel({ provider: 'deepseek', model: 'deepseek-chat' }, undefined)).rejects.toMatchObject({ status: 503 })
    await expect(validateKnowledgeModel('deepseek/deepseek-chat', read)).rejects.toMatchObject({ status: 400 })
  })
})

it('serves knowledge summary, insights, review, distill, session switches and engine settings, degrading when the plugin is absent', async () => {
  const root = mkdtempSync(join(tmpdir(), 'knowledge-routes-'))
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => handler ? void handler(req, res) : res.writeHead(404).end())
  await listenFetchSafeServer(server)
  const request = (route: string, method = 'GET', body?: unknown, owner = true) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/${route}`, {
    method, headers: { cookie: owner ? 'owner' : '', 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const prompts: unknown[] = []
  let optionsAtPrompt: unknown
  ctx.provide('workspaceRegistry', { create: async () => ({ id: 'knowledge-ws' }) } as never)
  ctx.provide('sessionController', {
    create: async (r: { sessionId: string }) => r,
    state: async () => ({ running: false }),
    events: async () => ({ cursor: -1, records: [], hasMore: false }),
    cancel: async () => ({ ok: true }),
    modelCatalog: async () => catalog,
    prompt: async (req: unknown) => { prompts.push(req); optionsAtPrompt = ctx.werdenWorkspace.getSessionContextOptions('s1'); return { accepted: true } },
  } as never)
  ctx.provide('webServer', { register: (r: { handler: typeof handler }) => { handler = r.handler; return () => { handler = undefined } } } as never)
  ctx.provide('connection', { fetch: { register: () => () => {} }, admit: (req: IncomingMessage) => req.headers.cookie === 'owner' ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } } : { rejection: 401 } } as never)
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    await ctx.plugin(bridge).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't1', slug: 'guidance', title: '扩散引导', phase: 'surveying', updatedAt: 0 })
    ws.bindSession({ sessionId: 's1', topicId: 't1', presetId: 'werden-literature', title: '文献', state: 'active' })

    // Plugin row disabled: the summary says so honestly; mutating routes report 503.
    expect((await request('knowledge/summary?topicId=t1', 'GET', undefined, false)).status).toBe(401)
    expect(await (await request('knowledge/summary?topicId=t1')).json()).toEqual({ summary: expect.objectContaining({ ready: false, topicId: 't1', cardCount: 0, degradedReason: 'KNOWLEDGE_DISABLED' }) })
    expect((await request('knowledge/summary?topicId=missing')).status).toBe(404)
    const off = await request('knowledge/insights?topicId=t1')
    expect(off.status).toBe(503)
    expect(await off.json()).toMatchObject({ code: 'KNOWLEDGE_UNAVAILABLE' })

    // Session switch works without the plugin: it is a Werden fact, defaulting to the global preference.
    expect(await (await request('sessions/s1/context-options')).json()).toEqual({ domainKnowledge: null, effective: { domainKnowledge: true } })
    expect((await request('sessions/s1/context-options', 'PUT', { domainKnowledge: 'yes' })).status).toBe(400)
    expect((await request('sessions/s1/context-options', 'PUT', { domainKnowledge: false, extra: 1 })).status).toBe(400)
    expect(await (await request('sessions/s1/context-options', 'PUT', { domainKnowledge: false })).json()).toEqual({ domainKnowledge: false, effective: { domainKnowledge: false } })
    expect(await (await request('sessions/s1/context-options', 'PUT', { domainKnowledge: null })).json()).toEqual({ domainKnowledge: null, effective: { domainKnowledge: true } })
    expect((await request('sessions/missing/context-options')).status).toBe(404)

    // Prompt carries the composer chip: the override is written before the host starts the turn.
    expect((await request('sessions/s1/prompt', 'POST', { text: '这个领域里有哪些死胡同？', domainKnowledge: false })).status).toBe(200)
    expect(optionsAtPrompt).toEqual({ domainKnowledge: false })
    expect(prompts).toEqual([expect.objectContaining({ sessionId: 's1', content: [{ type: 'text', text: '这个领域里有哪些死胡同？' }] })])
    expect(JSON.stringify(prompts)).not.toContain('domainKnowledge')
    expect((await request('sessions/s1/prompt', 'POST', { text: 'x', domainKnowledge: 'on' })).status).toBe(400)
    expect((await request('sessions/s1/prompt', 'POST', { domainKnowledge: true })).status).toBe(400)
    expect(ws.getSessionContextOptions('s1')).toEqual({ domainKnowledge: false })
    expect(prompts).toHaveLength(1)

    // Engine settings: switches default on, models are validated against the host catalog.
    expect(await (await request('settings/engines')).json()).toMatchObject({ domainKnowledgeAutoExtract: true, domainKnowledgeDefaultInChat: true, knowledgeWeakModel: null, knowledgeStrongModel: null })
    expect((await request('settings/engines', 'PUT', { domainKnowledgeAutoExtract: 'off' })).status).toBe(400)
    expect((await request('settings/engines', 'PUT', { knowledgeWeakModel: { provider: 'deepseek', model: 'nope' } })).status).toBe(422)
    const saved = await request('settings/engines', 'PUT', { domainKnowledgeDefaultInChat: false, knowledgeWeakModel: { provider: 'deepseek', model: 'deepseek-lite' }, knowledgeStrongModel: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' } })
    expect(await saved.json()).toMatchObject({ domainKnowledgeDefaultInChat: false, knowledgeWeakModel: { provider: 'deepseek', model: 'deepseek-lite' }, knowledgeStrongModel: { reasoningEffort: 'high' } })
    expect(await (await request('sessions/s1/context-options', 'PUT', { domainKnowledge: null })).json()).toEqual({ domainKnowledge: null, effective: { domainKnowledge: false } })
    expect((await request('preferences', 'PUT', { knowledgeStrongModel: { provider: 'offline', model: 'm' } })).status).toBe(422)
    expect(await (await request('preferences', 'PUT', { knowledgeStrongModel: null })).json()).toMatchObject({ knowledgeStrongModel: null })

    // Ingest exposes the knowledge stage and accepts the backfill control with an optional source.
    const job = { jobId: 'j', sourceId: 'p1', title: 'P', sourceKind: 'paper', stage: 'ready', parseDone: true, deriveDone: true, embedDone: true, condenseDone: true, condenseStatus: 'degraded', condenseReason: 'MISSING_CREDENTIAL', extractor: 'mineru', priority: 0, attempts: 1, errorCode: null, errorMessage: 'private', startedAt: null, updatedAt: 1 }
    const status = { paused: false, running: false, total: 1, done: 1, jobs: [job], lastError: null }
    const control = vi.fn(async () => status)
    ctx.provide('werdenIngest', { control, getStatus: () => status, retryEmbedding: () => {}, reindex: () => 0 } as never)
    const ingest = await (await request('ingest/status')).json()
    expect(ingest.jobs[0]).toEqual(expect.objectContaining({ condenseDone: true, condenseStatus: 'degraded', condenseReason: 'MISSING_CREDENTIAL' }))
    expect(ingest.jobs[0]).not.toHaveProperty('errorMessage')
    expect((await request('ingest/control', 'POST', { action: 'requeue-condensing' })).status).toBe(200)
    expect(control).toHaveBeenLastCalledWith('requeue-condensing', undefined, expect.any(AbortSignal))
    expect((await request('ingest/control', 'POST', { action: 'requeue-condensing', sourceId: 'p1' })).status).toBe(200)
    expect(control).toHaveBeenLastCalledWith('requeue-condensing', 'p1', expect.any(AbortSignal))
    expect((await request('ingest/control', 'POST', { action: 'requeue-condensing', sourceId: '' })).status).toBe(400)

    // Plugin present (a service double keeps this a Bridge contract test).
    const insight = { insightId: 'i-1', topicId: 't1', kind: 'method', status: 'draft', revision: 1 }
    const review = vi.fn((id: string, action: unknown, revision: number) => {
      if (revision !== 1) throw Object.assign(new Error('洞察已被修改'), { code: 'VERSION_CONFLICT' })
      if (id !== 'i-1') throw Object.assign(new Error('洞察不存在'), { code: 'KNOWLEDGE_INSIGHT_NOT_FOUND' })
      return { ...insight, status: (action as { action: string }).action === 'accept' ? 'reviewed' : 'disputed', revision: 2 }
    })
    const listInsights = vi.fn(() => [insight])
    const distill = vi.fn((topicId: string, options: unknown) => ({ status: 'started', topicId, options }))
    ctx.provide('werdenKnowledge', {
      summary: (topicId: string | null) => ({ ready: true, topicId, cardCount: 3, insightCount: 1, deadEndCount: 0, reviewedCount: 0, pendingPaperCount: 0, undistilledCardCount: 0, distilling: false, degradedReason: null, lastDistilledAt: 5 }),
      listInsights, listThreads: () => [{ threadId: 'th', name: '引导强度' }],
      inspectInsight: (id: string) => id === 'i-1' ? { insight, evidence: [] } : null,
      review, distill,
    } as never)
    expect(await (await request('knowledge/summary')).json()).toEqual({ summary: expect.objectContaining({ ready: true, topicId: null, cardCount: 3 }) })
    expect(await (await request('knowledge/insights?topicId=t1&kind=method&limit=20')).json()).toEqual({ insights: [insight], threads: [{ threadId: 'th', name: '引导强度' }] })
    expect(listInsights).toHaveBeenLastCalledWith({ topicId: 't1', kind: 'method', limit: 20 })
    expect(await (await request('knowledge/insights')).json()).toEqual({ insights: [insight] })
    for (const bad of ['kind=opinion', 'status=live', 'limit=0', 'limit=abc']) expect((await request(`knowledge/insights?${bad}`)).status).toBe(400)
    const searchInsights = vi.fn(async () => ({tier:'R1',mode:'semantic',degraded:false,reason:null,hits:[
      {kind:'insight',insightId:'i-1',status:'draft',anchorId:'a1',score:1},
      {kind:'insight',insightId:'outside-scope',status:'draft',anchorId:'a2',score:1},
    ]}))
    ctx.provide('werdenRetriever', {searchInsights} as never)
    expect((await request('knowledge/insights?topicId=t1&q=query', 'GET', undefined, false)).status).toBe(401)
    expect((await request('knowledge/insights?topicId=missing&q=query')).status).toBe(404)
    expect((await request('knowledge/insights?topicId=t1&q=')).status).toBe(400)
    expect(await (await request('knowledge/insights?topicId=t1&q=query')).json()).toMatchObject({tier:'R1',degraded:false,
      insights:[insight],hits:[{kind:'insight',insightId:'i-1',status:'draft',anchorId:'a1'}]})
    expect(searchInsights).toHaveBeenCalledExactlyOnceWith('query',['i-1'],expect.any(AbortSignal))
    expect(await (await request('knowledge/insights/i-1')).json()).toEqual({ insight, evidence: [] })
    expect((await request('knowledge/insights/i-404')).status).toBe(404)
    expect(await (await request('knowledge/insights/i-1/review', 'POST', { action: 'accept', expectedRevision: 1 })).json()).toEqual({ insight: expect.objectContaining({ status: 'reviewed', revision: 2 }) })
    expect((await request('knowledge/insights/i-1/review', 'POST', { action: 'accept', expectedRevision: 3 })).status).toBe(409)
    expect((await request('knowledge/insights/i-9/review', 'POST', { action: 'dispute', expectedRevision: 1 })).status).toBe(404)
    expect((await request('knowledge/insights/i-1/review', 'POST', { action: 'accept' })).status).toBe(400)
    expect(await (await request('knowledge/distill', 'POST', { topicId: 't1', force: true })).json()).toEqual({ status: 'started', topicId: 't1', options: { force: true } })
    expect((await request('knowledge/distill', 'POST', { topicId: 'missing' })).status).toBe(404)
    expect((await request('knowledge/distill', 'POST', { topicId: 't1', force: 'yes' })).status).toBe(400)
    expect((await request('knowledge/distill')).status).toBe(405)
  } finally {
    await ctx.fiber.dispose()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(root, { recursive: true, force: true })
  }
})
