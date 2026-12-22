import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, FiberState } from '@deepseek-ai/cordis'
import { ReasoningEffortId, type LlmRuntime, type ResolvedRetryPolicy } from '@deepseek-ai/dsh-llm'
import * as agents from '@werden-science/dsh-agents'
import { estimateTokens, type DomainInsightDraft, type KnowledgeModelSelection, type PaperCardDoc } from '@werden-science/dsh-contracts'
import * as workspace from '@werden-science/dsh-workspace'
import type { SourceAnchor, WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as pluginMod from '../src/index.ts'
import {
  buildExcerpt,
  failureReason,
  HostDefaultModel,
  KnowledgeEngine,
  KnowledgeLlmRunner,
  knowledgeTools,
  LAYER_A_TOKEN_BUDGET,
  leastReasoning,
  parseCard,
  parseDistill,
  parseJsonObject,
  parseVerdicts,
  rankForIndex,
  renderIndex,
} from '../src/index.ts'
import { CARD_SYSTEM } from '../src/card-extractor.ts'
import { CHECK_SYSTEM } from '../src/adversarial-checker.ts'
import { DISTILL_SYSTEM } from '../src/thread-distiller.ts'

// ── scripted host model (H63 shape: prepareCall → PreparedLlmCall.stream) ──────────────

type Reply = { text: string; end?: 'max-tokens' | 'disconnect' } | { code: string; retryAfter?: number } | { hang: true } | { finish: 'tool-calls' }
interface StreamCall { provider: string; model: string; reasoningEffort?: string; maxTokens?: number; system?: string; purpose?: string; prompt: string; signal?: AbortSignal }

const fastPolicy: ResolvedRetryPolicy = { mode: 'normal', maxRetries: 2, retryableCodes: ['RATE_LIMIT'], initialDelayMs: 1, maxDelayMs: 50, jitterRatio: 0 }
const routeModel = { reasoning: { efforts: [{ id: ReasoningEffortId('minimal') }, { id: ReasoningEffortId('high') }] } }

async function* chunks(reply: Reply, signal: AbortSignal | undefined) {
  if ('hang' in reply) {
    if (!signal?.aborted) await new Promise(resolve => signal?.addEventListener('abort', resolve, { once: true }))
    yield { type: 'finish' as const, reason: { kind: 'aborted' as const, failure: { code: 'ABORTED', message: 'aborted' } } }
    return
  }
  if ('finish' in reply) { yield { type: 'finish' as const, reason: { kind: 'tool-calls' as const } }; return }
  if ('text' in reply) {
    yield { type: 'block-start' as const, index: 0, blockType: 'text' as const }
    yield { type: 'text-delta' as const, index: 0, text: reply.text }
    if (reply.end !== 'disconnect') yield { type: 'finish' as const, reason: { kind: reply.end ?? 'stop' } }
    return
  }
  yield { type: 'finish' as const, reason: { kind: 'error' as const, failure: { code: reply.code, message: `${reply.code} failure`, ...(reply.retryAfter ? { providerRetryAfterMs: reply.retryAfter } : {}) } } }
}

function scriptedLlm(script: (call: StreamCall, index: number) => Reply, options: { policy?: ResolvedRetryPolicy; prepareError?: unknown } = {}) {
  const calls: StreamCall[] = []
  const runtime = {
    async prepareCall(config: { provider: string; model: string; reasoningEffort?: string; maxTokens?: number }, _signal?: AbortSignal, configure?: (controls: object, model: object) => object) {
      if (options.prepareError) throw options.prepareError
      const { provider, model, ...controls } = config
      const final = { provider, model, ...(configure ? configure(controls, routeModel) : controls) }
      return {
        config: final,
        retryPolicy: options.policy ?? fastPolicy,
        stream(request: { provider: string; model: string; reasoningEffort?: string; maxTokens?: number; system?: string; purpose?: string; signal?: AbortSignal; messages: { content: { text: string }[] }[] }) {
          const call: StreamCall = { provider: request.provider, model: request.model, ...(request.reasoningEffort ? { reasoningEffort: request.reasoningEffort } : {}), ...(request.maxTokens !== undefined ? { maxTokens: request.maxTokens } : {}), ...(request.system ? { system: request.system } : {}), ...(request.purpose ? { purpose: request.purpose } : {}), prompt: request.messages[0]!.content[0]!.text, ...(request.signal ? { signal: request.signal } : {}) }
          calls.push(call)
          return chunks(script(call, calls.length), request.signal)
        },
      }
    },
  }
  return { runtime: runtime as unknown as LlmRuntime, calls }
}

const weak: KnowledgeModelSelection = { provider: 'scripted', model: 'weak-1' }
const strong: KnowledgeModelSelection = { provider: 'scripted', model: 'strong-1' }
const models = (picked: { weak?: KnowledgeModelSelection | null; strong?: KnowledgeModelSelection | null; host?: KnowledgeModelSelection } = { weak, strong }) => ({
  preference: (tier: 'weak' | 'strong') => picked[tier],
  hostDefault: () => picked.host,
})

// ── workspace fixtures ────────────────────────────────────

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => { while (cleanup.length) await cleanup.pop()!() })

async function host(options: { catalog?: () => Promise<unknown>; modelControllerCatalog?: () => Promise<unknown> } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'werden-knowledge-plugin-'))
  const ctx = new Context()
  cleanup.push(() => rmSync(root, { recursive: true, force: true }))
  cleanup.push(async () => { await ctx.fiber.dispose() })
  ctx.provide('workspaceRegistry', { create: async () => ({ id: 'knowledge-ws' }) } as never)
  const legacyCatalog = options.catalog ?? (async () => ({ default: { provider: 'scripted', model: 'host-default' } }))
  ctx.provide('sessionController', {
    create: async (r: { sessionId: string }) => r,
    state: async () => ({ running: false }),
    prompt: async () => ({ opId: 'op' }),
    cancel: async () => ({ ok: true }),
    events: async () => ({ records: [], hasMore: false }),
    ...(options.modelControllerCatalog ? {} : { modelCatalog: legacyCatalog }),
  } as never)
  if (options.modelControllerCatalog) {
    ctx.provide('modelController', { catalog: options.modelControllerCatalog } as never)
  }
  await ctx.plugin(workspace, { dataRoot: root }).await()
  await ctx.plugin(agents).await()
  const ws = ctx.werdenWorkspace
  ws.upsertTopic({ id: 't1', slug: 'diffusion', title: '扩散模型引导', phase: 'surveying', updatedAt: 0 })
  ws.upsertTopic({ id: 't2', slug: 'robotics', title: '机器人', phase: 'surveying', updatedAt: 0 })
  return { ctx, ws }
}

function seedPaper(ws: WerdenWorkspaceService, id: string, topicId: string, texts: string[]) {
  const paper = ws.paperCatalog.import({ source: 'crossref', sourceId: id, title: `Paper ${id}`, authors: [], year: 2024, doi: null, arxiv: null, pmid: null, url: '' }, topicId)
  const parse = ws.evidence.saveParse({ paperId: paper.paperId, parseId: `parse-${id}`, quality: 'text-only', blocks: texts.map((text, i) => ({ text, kind: 'text', page: i + 1, bbox: null })) })
  return { paperId: paper.paperId, parseId: parse.parseId, anchors: parse.blocks.map(b => b.anchorId) }
}

const cardDoc = (anchorIds: string[], problem = '扩散模型采样保真度不足'): PaperCardDoc => ({
  problem, priorAssumption: '更多步数总能提升质量', authorBet: '无分类器引导可替代分类器', methodGist: 'classifier-free guidance',
  keyResult: '高引导系数下 FID 下降', ablationSupportsBet: 'partial', negativeFindings: [], surprise: '', enables: '', obsoletes: '', anchorIds, readDepth: 'body',
})

const methodDraft = (statement: string): DomainInsightDraft => ({
  statement, scope: '图像扩散模型', worksWhen: '采样步数不少于 50', cost: '推理需要两次前向',
  implies: [], searchHooks: { keywords: ['guidance'], subClaims: [], negations: [] },
  counterEvidenceStatus: { state: 'not-searched', scope: '测试', checkedAt: 1 },
})

const exec = () => ({ agent: { id: 's1' }, signal: new AbortController().signal }) as never

// ── model reply parsing ──────────────────────────────────

describe('model reply parsing', () => {
  it('extracts the first JSON object from fenced, prose-wrapped or string-heavy replies and rejects the rest', () => {
    expect(parseJsonObject('好的：\n```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(parseJsonObject('结果 {"text":"含有 } 与 { 的字符串","n":[1,{"k":"\\"q\\""}]} 以上')).toEqual({ text: '含有 } 与 { 的字符串', n: [1, { k: '"q"' }] })
    expect(parseJsonObject('```\nnot json\n``` {"fallback":true}')).toEqual({ fallback: true })
    expect(parseJsonObject('[1,2]')).toBeUndefined()
    expect(parseJsonObject('{"broken": }')).toBeUndefined()
    expect(parseJsonObject('没有 JSON')).toBeUndefined()
  })

  it('builds a numbered excerpt, skips noise blocks and reports read depth honestly', () => {
    const anchor = (i: number, text: string, kind = 'text'): SourceAnchor => ({ anchorId: `a${i}`, blockId: `b${i}`, parseId: 'p', paperId: 'x', text, kind, page: i + 1, bbox: null, precision: 'page' } as SourceAnchor)
    const small = buildExcerpt([anchor(0, 'Running header', 'header'), anchor(1, 'We propose a guidance method for diffusion.'), anchor(2, 'tiny'), anchor(3, 'Ablation removes the gain at low step counts.'), anchor(4, '[1] Ho et al.', 'reference')])
    expect(small).toMatchObject({ anchorIds: ['a1', 'a3'], readDepth: 'full' })
    expect(small.text).toBe('[#0 p2] We propose a guidance method for diffusion.\n[#1 p4] Ablation removes the gain at low step counts.')
    const big = buildExcerpt(Array.from({ length: 400 }, (_, i) => anchor(i, `${'long block text '.repeat(70)}${i}`)))
    expect(big.text.length).toBeLessThanOrEqual(24_000)
    expect(big.readDepth).toBe('abstract')
    expect(big.anchorIds.length).toBeGreaterThan(10)
  })

  it('maps card anchors by index, drops unknown ones and rejects cards without problem or result', () => {
    const excerpt = { text: '', anchorIds: ['a0', 'a1', 'a2'], readDepth: 'body' as const }
    const card = parseCard(JSON.stringify({ problem: ' 问题 ', keyResult: '结果', ablationSupportsBet: 'maybe', negativeFindings: ['局限', '', 3], anchors: [2, '#0', 9, -1, 'x', 2] }), excerpt)
    expect(card).toMatchObject({ problem: '问题', keyResult: '结果', ablationSupportsBet: 'unknown', negativeFindings: ['局限'], anchorIds: ['a2', 'a0'], readDepth: 'body' })
    expect(() => parseCard('{"problem":"只有问题"}', excerpt)).toThrow(expect.objectContaining({ reason: 'KNOWLEDGE_OUTPUT_INVALID' }))
    expect(() => parseCard('抱歉', excerpt)).toThrow(expect.objectContaining({ reason: 'KNOWLEDGE_OUTPUT_INVALID' }))
  })

  it('does not coerce blank anchor or card numbers into evidence from the first passage', () => {
    const invalid = [null, false, '', ' ', '#', [], '0.0', '0e0']
    const doc = parseCard(JSON.stringify({ problem: '问题', keyResult: '结果', anchors: invalid }), { text: '', anchorIds: ['a'], readDepth: 'body' })
    expect(doc.anchorIds).toEqual([])
    const cards = [{ cardId: 'c', paperId: 'p', parseId: 'v', modelId: 'm', topicIds: ['t1'], distilled: false, updatedAt: 0, doc: cardDoc(['a']) }]
    const support = invalid.map(card => ({ card, anchor: 0, quote: 'result', claim: '支撑' }))
    const raw = { insights: [{ kind: 'method', ...methodDraft('不应错绑到第一篇论文'), support }] }
    expect(parseDistill(JSON.stringify(raw), cards, 'm', new Map([['c', [{ anchorId: 'a', text: 'result' }]]])).insights).toEqual([])
  })

  it('keeps valid threads and insights, rejects each invalid insight individually', () => {
    const cards = ['c0', 'c1'].map((cardId, i) => ({ cardId, paperId: `p${i}`, parseId: `v${i}`, modelId: 'm', topicIds: ['t1'], distilled: false, createdAt: 0, updatedAt: 0, doc: cardDoc([`a${i}`]) }))
    const out = parseDistill(JSON.stringify({
      threads: [
        { name: '引导强度', question: '引导系数如何影响保真度', papers: [{ card: 0, role: 'origin', note: '提出' }, { card: 1, role: 'bogus' }, { card: 7, role: 'advance' }], trendNote: { anomalies: ['低步数异常'], nextUnclaimed: ['自适应引导'] } },
        { name: '引导强度', papers: [{ card: 1, role: 'advance' }] },
        { name: '无论文', papers: [] },
      ],
      insights: [
        { kind: 'method', statement: '高步数下引导稳定有效', scope: '图像扩散', worksWhen: '步数≥50', cost: '两次前向', negations: ['低步数无收益'], confidence: 3, support: [{ card: 0, claim: '支撑' }], contradict: [{ card: 1, claim: '反驳' }, { card: 9, claim: '越界' }] },
        { kind: 'method', statement: '缺成本', scope: 'x', worksWhen: 'y', support: [{ card: 0, claim: 'z' }] },
        { kind: 'dead_end', statement: '无支撑', scope: 'x', revivalCondition: 'y', support: [] },
        { kind: 'opinion', statement: '未知类型', scope: 'x', support: [{ card: 0, claim: 'z' }] },
        'noise',
      ],
    }), cards, 'scripted/strong-1')
    expect(out.threads).toHaveLength(1)
    expect(out.threads[0]).toMatchObject({ name: '引导强度', doc: { paperRoles: [{ paperId: 'p0', role: 'origin' }], modelId: 'scripted/strong-1', trendNote: { anomalies: ['低步数异常'], nextUnclaimed: ['自适应引导'], whatChanges: '' } } })
    expect(out.insights).toHaveLength(1)
    expect(out.insights[0]).toMatchObject({ kind: 'method', confidence: 1, draft: { modelId: 'scripted/strong-1', searchHooks: { negations: ['低步数无收益'] } } })
    expect(out.insights[0]!.contradict.map(e => e.card.cardId)).toEqual(['c1'])
    expect(out.rejected).toBe(4)
    expect(() => parseDistill('no json', cards, 'm')).toThrow(expect.objectContaining({ reason: 'KNOWLEDGE_OUTPUT_INVALID' }))
  })

  it('accepts only contradict/support verdicts that point at a real candidate', () => {
    const candidates = [{ paperId: 'p', anchorId: 'a', text: '片段', source: 'material' as const }]
    expect(parseVerdicts(JSON.stringify({ verdicts: [
      { index: 0, stance: 'contradict', claim: '低步数无收益', condition: '步数<20' },
      { index: 0, stance: 'irrelevant', claim: '无关' },
      { index: 3, stance: 'support', claim: '越界' },
      { index: 0, stance: 'support', claim: '' },
    ] }), candidates)).toEqual([{ stance: 'contradict', sourceKind: 'paper', paperId: 'p', anchorId: 'a', readDepth: null, claim: '低步数无收益', excerpt: '片段', condition: '步数<20' }])
  })
})

// ── H63 runner: one stream is one provider attempt ───────────────────

describe('KnowledgeLlmRunner', () => {
  const run = (runner: KnowledgeLlmRunner, tier: 'weak' | 'strong' = 'weak', signal = new AbortController().signal) =>
    runner.runText({ tier, system: 'sys', prompt: 'hello', maxTokens: 100, signal })

  it('calls the weak model at the least reasoning effort and tags the purpose', async () => {
    const llm = scriptedLlm(() => ({ text: '{"ok":true}' }))
    const runner = new KnowledgeLlmRunner(() => llm.runtime, models())
    await expect(run(runner)).resolves.toEqual({ text: '{"ok":true}', modelId: 'scripted/weak-1', attempts: 1 })
    await run(runner, 'strong')
    expect(llm.calls).toEqual([
      expect.objectContaining({ model: 'weak-1', reasoningEffort: 'minimal', system: 'sys', purpose: 'werden-knowledge', prompt: 'hello' }),
      expect.objectContaining({ model: 'strong-1', purpose: 'werden-knowledge' }),
    ])
    expect(llm.calls[1]!.reasoningEffort).toBeUndefined()
    const explicit = scriptedLlm(() => ({ text: 'x' }))
    await run(new KnowledgeLlmRunner(() => explicit.runtime, models({ weak: { ...weak, reasoningEffort: 'high' } })))
    expect(explicit.calls[0]!.reasoningEffort).toBe('high')
    expect(leastReasoning({ maxTokens: 9 }, routeModel)).toEqual({ maxTokens: 9, reasoningEffort: 'minimal' })
    expect(leastReasoning({ maxTokens: 9 }, {})).toEqual({ maxTokens: 9 })
  })

  it('retries RATE_LIMIT per the route policy, honouring the provider retry-after', async () => {
    const sleeps: number[] = []
    const llm = scriptedLlm((_call, i) => i === 1 ? { code: 'RATE_LIMIT', retryAfter: 30 } : { text: 'second time' })
    const runner = new KnowledgeLlmRunner(() => llm.runtime, models(), { sleep: async ms => { sleeps.push(ms) }, random: () => 0.5 })
    await expect(run(runner)).resolves.toMatchObject({ text: 'second time', attempts: 2 })
    expect(sleeps).toEqual([30])

    const always = scriptedLlm(() => ({ code: 'RATE_LIMIT' }))
    const bounded = new KnowledgeLlmRunner(() => always.runtime, models(), { maxAttempts: 3, sleep: async ms => { sleeps.push(ms) }, random: () => 0.5 })
    await expect(run(bounded)).rejects.toMatchObject({ code: 'KNOWLEDGE_DEGRADED', reason: 'RATE_LIMIT' })
    expect(always.calls).toHaveLength(3)
    expect(sleeps).toEqual([30, 1, 2])
  })

  it('degrades on credential, empty and preparation failures without retrying them', async () => {
    const missing = scriptedLlm(() => ({ code: 'MISSING_CREDENTIAL' }))
    await expect(run(new KnowledgeLlmRunner(() => missing.runtime, models()))).rejects.toMatchObject({ reason: 'MISSING_CREDENTIAL' })
    expect(missing.calls).toHaveLength(1)
    const empty = scriptedLlm(() => ({ text: '   ' }))
    await expect(run(new KnowledgeLlmRunner(() => empty.runtime, models()))).rejects.toMatchObject({ reason: 'EMPTY_RESPONSE' })
    const unknown = scriptedLlm(() => ({ text: '' }), { prepareError: Object.assign(new Error('no such model'), { code: 'UNKNOWN_MODEL' }) })
    await expect(run(new KnowledgeLlmRunner(() => unknown.runtime, models()))).rejects.toMatchObject({ reason: 'UNKNOWN_MODEL' })
    const odd = scriptedLlm(() => ({ code: 'WEIRD_PROVIDER_STATE' }))
    await expect(run(new KnowledgeLlmRunner(() => odd.runtime, models()))).rejects.toMatchObject({ code: 'KNOWLEDGE_LLM_FAILED' })
    const tools = scriptedLlm(() => ({ finish: 'tool-calls' }))
    await expect(run(new KnowledgeLlmRunner(() => tools.runtime, models()))).rejects.toMatchObject({ code: 'KNOWLEDGE_OUTPUT_INVALID' })
    expect(failureReason({ code: 'QUOTA' })).toBe('QUOTA')
    expect(failureReason({ code: 'WEIRD' })).toBeUndefined()
  })

  it('respects a provider that allows no retries and never accepts an unterminated stream', async () => {
    const llm = scriptedLlm(() => ({ text: '{"ok":true}', end: 'disconnect' }), { policy: { ...fastPolicy, maxRetries: 0, retryableCodes: ['STREAM_CLOSED'] } })
    await expect(run(new KnowledgeLlmRunner(() => llm.runtime, models()))).rejects.toMatchObject({ reason: 'STREAM_CLOSED' })
    expect(llm.calls).toHaveLength(1)
  })

  it('resolves weak → strong → host default, and degrades when no model or host service exists', async () => {
    const llm = scriptedLlm(() => ({ text: 'ok' }))
    const onlyStrong = new KnowledgeLlmRunner(() => llm.runtime, models({ weak: null, strong }))
    await expect(onlyStrong.resolveSelection('weak')).resolves.toEqual(strong)
    expect(onlyStrong.available()).toBe(true)
    expect(new KnowledgeLlmRunner(() => llm.runtime, models({ weak })).available()).toBe(false)
    await expect(new KnowledgeLlmRunner(() => llm.runtime, models({ weak: null, strong: null, host: { provider: 'h', model: 'd' } })).resolveSelection('strong')).resolves.toEqual({ provider: 'h', model: 'd' })
    const none = new KnowledgeLlmRunner(() => llm.runtime, models({}))
    expect(none.available()).toBe(false)
    await expect(run(none)).rejects.toMatchObject({ reason: 'KNOWLEDGE_LLM_UNAVAILABLE' })
    const noHost = new KnowledgeLlmRunner(() => undefined, models())
    expect(noHost.available()).toBe(false)
    await expect(run(noHost)).rejects.toMatchObject({ reason: 'KNOWLEDGE_LLM_UNAVAILABLE' })
  })

  it('propagates the caller abort as-is instead of reporting a degraded model', async () => {
    const llm = scriptedLlm(() => ({ hang: true }))
    const controller = new AbortController()
    const pending = run(new KnowledgeLlmRunner(() => llm.runtime, models()), 'weak', controller.signal)
    await new Promise(resolve => setTimeout(resolve, 5))
    const reason = new Error('owner cancelled')
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
  })

  it('tracks the host default from the H52 catalog, awaits ensureReady() and tolerates a missing catalog', async () => {
    let releaseCatalog!: () => void
    const catalogGate = new Promise<void>(resolve => { releaseCatalog = resolve })
    const tracked = new HostDefaultModel(async () => {
      await catalogGate
      return { default: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: '' } }
    })
    expect(tracked.current()).toBeUndefined()
    const readyPromise = tracked.ensureReady()
    releaseCatalog()
    await expect(readyPromise).resolves.toEqual({ provider: 'deepseek', model: 'deepseek-chat' })
    expect(tracked.current()).toEqual({ provider: 'deepseek', model: 'deepseek-chat' })

    const broken = new HostDefaultModel(async () => { throw new Error('older host') })
    await expect(broken.ensureReady()).resolves.toBeUndefined()
    expect(broken.current()).toBeUndefined()

    const slow = new HostDefaultModel(() => new Promise(() => {}))
    const ac = new AbortController()
    const aborted = slow.ensureReady(ac.signal)
    const abortReason = new Error('startup cancelled')
    ac.abort(abortReason)
    await expect(aborted).rejects.toBe(abortReason)
  })
})

// ── Layer A index and Layer B tools ─────────────────────────────

describe('session context: index budget and tools', () => {
  it('renders nothing without knowledge and stays within the token budget when crowded', async () => {
    const { ws } = await host()
    expect(renderIndex(ws, 't1')).toBe('')
    for (let i = 0; i < 60; i++) ws.knowledge.createInsight({ topicId: 't1', kind: 'method', confidence: 0.5, draft: methodDraft(`第 ${i} 条方法：${'在高步数采样设置下保持稳定的引导增益并降低外部依赖，'.repeat(3)}`) })
    const dead = ws.knowledge.createInsight({ topicId: null, kind: 'dead_end', confidence: 0.6, draft: { ...methodDraft('低步数下加大引导系数无效'), revivalCondition: '出现更好的步数蒸馏方法' } }).insight
    const text = renderIndex(ws, 't1')
    expect(estimateTokens(text)).toBeLessThanOrEqual(LAYER_A_TOKEN_BUDGET)
    expect(text).toContain('使用纪律')
    expect(text).toMatch(/另有 \d+ 条未列出/)
    const firstLine = text.split('\n').find(line => line.startsWith('- ['))!
    expect(firstLine).toContain(`${dead.insightId.slice(0, 8)} | 死胡同 | draft | +0/-0 | 通用`)
    expect(firstLine).toContain('复活条件：出现更好的步数蒸馏方法')
    expect(renderIndex(ws, 't2')).toContain(dead.insightId.slice(0, 8))
    expect(rankForIndex(ws.knowledge.listInsights({ topicId: 't1', limit: 200 }))[0]!.kind).toBe('dead_end')
  })

  it('searches, inspects, lists threads, records dead ends and starts a distill for the bound topic only', async () => {
    const { ws } = await host()
    const p = seedPaper(ws, 'p1', 't1', ['Classifier-free guidance improves fidelity at high scale.', 'The gain vanishes below 20 steps.'])
    const card = ws.knowledge.upsertCard({ paperId: p.paperId, parseId: p.parseId, modelId: 'm', doc: cardDoc(p.anchors) })
    const { insight } = ws.knowledge.createInsight({ topicId: 't1', kind: 'method', confidence: 0.7, draft: methodDraft('无分类器引导在高步数下稳定提升保真度'),
      evidence: [{ stance: 'support', sourceKind: 'paper', paperId: p.paperId, anchorId: p.anchors[0]!, readDepth: 'body', claim: '高引导下保真度提升' }] })
    ws.knowledge.createInsight({ topicId: 't2', kind: 'method', confidence: 0.7, draft: methodDraft('无分类器引导用于机械臂策略') })
    ws.knowledge.replaceThreads('t1', [{ name: '引导强度', doc: { question: '引导系数', paperRoles: [{ paperId: p.paperId, role: 'origin', note: '' }], modelId: 'm',
      trendNote: { whatChanges: '', whatStays: '', abandoned: '', tensions: '', whatWorks: '', anomalies: [], nextUnclaimed: ['自适应引导'] } } }])
    const distills: Array<[string, boolean]> = []
    const tools = knowledgeTools({ ws, distill: (topicId, force) => { distills.push([topicId, force]); return { status: 'started', topicId } } }, { sessionId: 's1', topicId: 't1', presetId: 'werden-literature' })
    const tool = (name: string) => tools.find(t => t.name === name)!

    const scoped = await tool('werden_knowledge_search').execute({ query: '无分类器引导' } as never, exec()) as { insights: { insightId: string }[]; cards: { cardId: string }[] }
    expect(scoped.insights.map(i => i.insightId)).toEqual([insight.insightId])
    expect(scoped.cards.map(c => c.cardId)).toEqual([card.cardId])
    const all = await tool('werden_knowledge_search').execute({ query: '无分类器引导', scope: 'all' } as never, exec()) as { insights: unknown[] }
    expect(all.insights).toHaveLength(2)
    await expect(tool('werden_knowledge_search').execute({ query: '  ' } as never, exec())).rejects.toMatchObject({ name: 'ToolArgsError' })

    const inspected = await tool('werden_knowledge_inspect').execute({ id: insight.insightId.slice(0, 8) } as never, exec()) as { insight: { statement: string }; evidence: { page: number; paperTitle: string }[] }
    expect(inspected.insight.statement).toBe('无分类器引导在高步数下稳定提升保真度')
    expect(inspected.evidence).toEqual([expect.objectContaining({ page: 1, paperTitle: 'Paper p1', precision: 'page' })])
    const byCard = await tool('werden_knowledge_inspect').execute({ id: card.cardId } as never, exec()) as { card: { anchors: { page: number }[] } }
    expect(byCard.card.anchors.map(a => a.page)).toEqual([1, 2])
    await expect(tool('werden_knowledge_inspect').execute({ id: 'missing-id' } as never, exec())).rejects.toMatchObject({ name: 'ToolArgsError' })

    const threads = await tool('werden_knowledge_threads').execute({} as never, exec()) as { threads: { name: string; papers: { title: string }[] }[] }
    expect(threads.threads).toEqual([expect.objectContaining({ name: '引导强度', papers: [expect.objectContaining({ title: 'Paper p1', role: 'origin' })] })])

    const recorded = await tool('werden_knowledge_record_dead_end').execute({ statement: '20 步以下加大引导无效', scope: 'ImageNet 64', revivalCondition: '步数蒸馏成熟后', evidence: '本地实验 FID 无改善' } as never, exec()) as { created: boolean; insightId: string }
    expect(recorded.created).toBe(true)
    expect(ws.knowledge.getInsight(recorded.insightId)).toMatchObject({ kind: 'dead_end', topicId: 't1', supportCount: 1, doc: { history: [{ actor: 'user' }] } })
    const contradiction = await tool('werden_knowledge_record_dead_end').execute({ statement: '-', scope: '-', revivalCondition: '-', evidence: '低步数复现失败', contradictsInsightId: insight.insightId } as never, exec())
    expect(contradiction).toMatchObject({ created: false, insightId: insight.insightId, contradict: 1 })
    await expect(tool('werden_knowledge_record_dead_end').execute({ statement: 'x', scope: 'y', revivalCondition: 'z', evidence: 'e', contradictsInsightId: 'nope' } as never, exec())).rejects.toMatchObject({ name: 'ToolArgsError' })

    await expect(tool('werden_knowledge_distill').execute({ force: true } as never, exec())).resolves.toEqual({ status: 'started', topicId: 't1' })
    expect(distills).toEqual([['t1', true]])
  })
})

// ── engine end-to-end with a mocked ctx.llm ───────────────────────────

/** A deterministic model: answers card, distill and counter-check prompts by their system instruction. */
function researchModel(state: { failWith?: string; rateLimitOnce?: boolean }) {
  let rateLimited = false
  return (call: StreamCall): Reply => {
    if (state.failWith) return { code: state.failWith }
    if (state.rateLimitOnce && !rateLimited) { rateLimited = true; return { code: 'RATE_LIMIT', retryAfter: 2 } }
    if (call.system === CARD_SYSTEM) {
      const title = /论文标题：(.+)/.exec(call.prompt)![1]!
      return { text: JSON.stringify({ problem: `${title} 研究的采样保真度问题`, keyResult: `${title} 的 FID 结果`, ablationSupportsBet: 'yes', negativeFindings: title.endsWith('p3') ? ['低步数无收益'] : [], anchors: [0, 1] }) }
    }
    if (call.system === DISTILL_SYSTEM) {
      const index = Object.fromEntries([...call.prompt.matchAll(/\[卡片 (\d+)\] Paper (\w+)/g)].map(m => [m[2]!, Number(m[1])]))
      return { text: '```json\n' + JSON.stringify({
        threads: [{ name: '引导强度', question: '引导系数如何影响保真度', papers: [{ card: index.p1, role: 'origin', note: '提出' }, { card: index.p2, role: 'advance', note: '推进' }],
          trendNote: { whatChanges: '引导系数变大', abandoned: '外部分类器', anomalies: ['低步数收益消失'], nextUnclaimed: ['自适应引导系数'] } }],
        insights: [
          { kind: 'method', statement: '无分类器引导在高步数下稳定提升保真度', scope: '图像扩散模型', worksWhen: '采样步数不少于 50', cost: '两次前向', keywords: ['guidance'], negations: ['低步数无收益'], confidence: 0.7,
            support: [{ card: index.p1, anchor: 1, quote: 'FID drops from 12.1 to 8.4 at 250 steps.', claim: '高引导下 FID 下降' },
              { card: index.p2, anchor: 0, quote: 'Gains hold for 100 or more sampling steps.', claim: '复现了提升' }] },
          { kind: 'method', statement: '缺成本的方法', scope: 'x', worksWhen: 'y', support: [{ card: index.p1, claim: 'z' }] },
        ],
      }) + '\n```' }
    }
    if (call.system === CHECK_SYSTEM) {
      const index = [...call.prompt.matchAll(/^\[(\d+)\] (.+)$/gm)].find(m => /below 20/.test(m[2]!))?.[1]
      return { text: JSON.stringify({ verdicts: [{ index: index === undefined ? -1 : Number(index), stance: 'contradict', claim: '20 步以下收益消失', condition: '步数<20' }, { index: 99, stance: 'contradict', claim: '越界' }] }) }
    }
    return { code: 'UNEXPECTED_PROMPT' }
  }
}

describe('domain knowledge plugin', () => {
  it('exports a Config schema with documented defaults and skips everything when disabled', async () => {
    expect('default' in pluginMod).toBe(false)
    expect(pluginMod.Config({})).toEqual({ enabled: true, distillThreshold: 3, distillDelayMs: 4000, maxChecksPerRound: 6, maxAttempts: 3 })
    const { ctx } = await host()
    const baseline = ctx.werdenAgents.listContextContributors()
    expect(baseline.map(c => c.id)).toContain('continuity')
    expect(baseline.map(c => c.id)).not.toContain('werden-knowledge')
    expect(baseline.map(item => item.id).filter(id => id !== 'werden-working-docs' && id !== 'continuity')).toEqual(['werden-topic-root', 'werden-topic-sources'])
    const fiber = ctx.plugin(pluginMod, { enabled: false })
    await fiber.await()
    expect(fiber.state).toBe(FiberState.ACTIVE)
    expect(ctx.get('werdenKnowledge')).toBeUndefined()
    expect(ctx.werdenAgents.listContextContributors()).toEqual(baseline)
    await fiber.dispose()
    expect(ctx.werdenAgents.listContextContributors()).toEqual(baseline)
  })

  it('condenses papers, distills the topic on idle, checks counter-evidence, and degrades on missing credentials', async () => {
    const { ctx, ws } = await host()
    const state: { failWith?: string; rateLimitOnce?: boolean } = { rateLimitOnce: true }
    const llm = scriptedLlm(researchModel(state))
    ctx.provide('llm', llm.runtime as never)
    ws.preferences.putPreferences({ knowledgeWeakModel: weak, knowledgeStrongModel: strong })
    const papers = {
      p1: seedPaper(ws, 'p1', 't1', ['Classifier-free guidance improves fidelity at high guidance scale.', 'FID drops from 12.1 to 8.4 at 250 steps.']),
      p2: seedPaper(ws, 'p2', 't1', ['We reproduce guidance gains on ImageNet 128.', 'Gains hold for 100 or more sampling steps.']),
      p3: seedPaper(ws, 'p3', 't1', ['Few-step samplers revisit guidance.', 'Ablation: 低步数无收益 when steps fall below 20.']),
    }
    ws.bindSession({ sessionId: 's1', topicId: 't1', presetId: 'werden-literature', title: '文献' })
    const baseline = ctx.werdenAgents.listContextContributors()
    expect(baseline.map(c => c.id)).toContain('continuity')
    expect(baseline.map(c => c.id)).not.toContain('werden-knowledge')
    expect(baseline.map(item => item.id).filter(id => id !== 'werden-working-docs' && id !== 'continuity')).toEqual(['werden-topic-root', 'werden-topic-sources'])
    const fiber = ctx.plugin(pluginMod, { distillDelayMs: 0 })
    await fiber.await()
    const engine = ctx.werdenKnowledge as KnowledgeEngine
    const ingest = ctx.werdenKnowledgeIngest!
    expect(ingest).toBe(engine)
    expect(ingest.autoExtractEnabled()).toBe(true)

    const results = []
    for (const p of Object.values(papers)) results.push(await ingest.condensePaper({ paperId: p.paperId, parseId: p.parseId, signal: new AbortController().signal }))
    expect(results.map(r => r.status)).toEqual(['done', 'done', 'done'])
    expect(results[0]!.topicIds).toEqual(['t1'])
    // The first card hit RATE_LIMIT once and succeeded on the provider-policy retry.
    expect(llm.calls.filter(c => c.system === CARD_SYSTEM)).toHaveLength(4)
    expect(ws.knowledge.getCard(papers.p1.paperId, papers.p1.parseId)).toMatchObject({ modelId: 'scripted/weak-1', doc: { anchorIds: papers.p1.anchors, readDepth: 'full' } })

    ingest.onQueueIdle(['t1', 't1', 't2'])
    await engine.idle()
    const distillCalls = llm.calls.filter(c => c.system === DISTILL_SYSTEM)
    expect(distillCalls).toEqual([expect.objectContaining({ model: 'strong-1', purpose: 'werden-knowledge' })])
    expect(distillCalls[0]!.reasoningEffort).toBeUndefined()
    expect(llm.calls.filter(c => c.system !== DISTILL_SYSTEM).every(c => c.model === 'weak-1' && c.reasoningEffort === 'minimal')).toBe(true)

    const [insight] = ws.knowledge.listInsights({ topicId: 't1' })
    expect(ws.knowledge.listInsights({ topicId: 't1' })).toHaveLength(1)
    expect(insight).toMatchObject({ kind: 'method', status: 'draft', supportCount: 2, contradictCount: 1, doc: { counterEvidenceStatus: { state: 'found' } } })
    expect(insight!.doc.counterEvidenceStatus.scope).toContain('关键词')
    const evidence = ws.knowledge.listEvidence(insight!.insightId)
    expect(distillCalls[0]!.prompt).toContain('[原文 1] FID drops from 12.1 to 8.4 at 250 steps.')
    expect(evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ paperId: papers.p1.paperId, sourceKind: 'paper', anchorId: papers.p1.anchors[1], excerpt: 'FID drops from 12.1 to 8.4 at 250 steps.' }),
      expect.objectContaining({ paperId: papers.p2.paperId, sourceKind: 'author-claim', anchorId: null }),
      expect.objectContaining({ paperId: papers.p3.paperId, sourceKind: 'paper', anchorId: papers.p3.anchors[1], condition: '步数<20', excerpt: 'Ablation: 低步数无收益 when steps fall below 20.' }),
    ]))
    expect(ws.knowledge.listThreads('t1')).toEqual([expect.objectContaining({ name: '引导强度' })])
    expect(ws.knowledge.stats('t1')).toMatchObject({ cardCount: 3, undistilledCardCount: 0, insightCount: 1 })
    expect(ws.knowledge.distillState('t1')).toMatchObject({ status: 'done', insightsCreated: 1, reason: '1 条洞察未通过准入校验' })
    expect(engine.summary('t1')).toMatchObject({ ready: true, cardCount: 3, insightCount: 1, distilling: false, degradedReason: null, pendingPaperCount: 0 })

    // The contributor carries the index into Werden sessions and honours the per-session switch.
    const registered = ctx.werdenAgents.listContextContributors()
    expect(registered.filter(c => c.id !== 'werden-knowledge')).toEqual(baseline)
    expect(registered).toHaveLength(baseline.length + 1)
    const contributor = registered.find(item => item.id === 'werden-knowledge')
    const binding = { sessionId: 's1', topicId: 't1', presetId: 'werden-literature' }
    expect(contributor).toMatchObject({ id: 'werden-knowledge', order: 320, label: '领域知识' })
    expect(contributor!.isEnabled(binding)).toBe(true)
    expect(contributor!.render(binding)).toContain(insight!.insightId.slice(0, 8))
    expect(contributor!.tools(binding).map(t => t.name)).toEqual(['werden_knowledge_search', 'werden_knowledge_inspect', 'werden_knowledge_threads', 'werden_knowledge_record_dead_end', 'werden_knowledge_distill'])
    ws.preferences.putPreferences({ domainKnowledgeDefaultInChat: false })
    expect(contributor!.isEnabled(binding)).toBe(false)
    ws.setSessionContextOptions('s1', { domainKnowledge: true })
    expect(contributor!.isEnabled(binding)).toBe(true)

    // Manual distill: nothing new is idle, unknown topics are reported, force re-runs.
    expect(engine.distill('t1')).toEqual({ status: 'idle', topicId: 't1' })
    expect(engine.distill('nope')).toEqual({ status: 'degraded', reason: 'UNKNOWN_TOPIC', topicId: 'nope' })

    // Missing credentials: the paper degrades with the exact reason, the topic distill records it, nothing fails.
    state.failWith = 'MISSING_CREDENTIAL'
    const p4 = seedPaper(ws, 'p4', 't1', ['A fourth paper about guidance distillation.', 'It reports a 2x speedup.'])
    await expect(ingest.condensePaper({ paperId: p4.paperId, parseId: p4.parseId, signal: new AbortController().signal }))
      .resolves.toEqual({ status: 'degraded', reason: 'MISSING_CREDENTIAL', topicIds: ['t1'] })
    expect(engine.summary(null).degradedReason).toBe('MISSING_CREDENTIAL')
    expect(engine.distill('t1', { force: true })).toEqual({ status: 'started', topicId: 't1' })
    await engine.idle()
    expect(ws.knowledge.distillState('t1')).toMatchObject({ status: 'degraded', reason: 'MISSING_CREDENTIAL' })
    expect(engine.summary('t1').degradedReason).toBe('MISSING_CREDENTIAL')
    expect(ws.knowledge.listInsights({ topicId: 't1' })).toHaveLength(1)

    // A parse that is not this paper's is a degraded card, not a crash.
    await expect(ingest.condensePaper({ paperId: p4.paperId, parseId: papers.p1.parseId, signal: new AbortController().signal }))
      .resolves.toMatchObject({ status: 'degraded', reason: 'KNOWLEDGE_PARSE_MISSING' })

    await fiber.dispose()
    expect(ctx.get('werdenKnowledge')).toBeUndefined()
    expect(ctx.get('werdenKnowledgeIngest')).toBeUndefined()
    expect(ctx.werdenAgents.listContextContributors()).toEqual(baseline)
  })

  it('retains pending cards and existing threads across invalid, truncated and empty responses until a valid manual retry', async () => {
    const { ctx, ws } = await host()
    const p = seedPaper(ws, 'p1', 't1', ['Classifier-free guidance improves fidelity.', 'FID drops from 12.1 to 8.4 at 250 steps.'])
    ws.knowledge.upsertCard({ paperId: p.paperId, parseId: p.parseId, modelId: 'weak', doc: cardDoc(p.anchors) })
    const original = researchModel({})
    const bad: [Reply, string][] = [
      [{ text: '{"insights":' }, 'KNOWLEDGE_OUTPUT_INVALID'],
      [{ text: '{}' }, 'KNOWLEDGE_OUTPUT_INVALID'],
      [{ text: '{"threads":[],"insights":[]}' }, 'KNOWLEDGE_NO_VALID_INSIGHTS'],
      [{ text: '{"threads":[{"name":"无效轮次","papers":[{"card":0,"role":"origin"}]}],"insights":[{"kind":"method"}]}' }, 'KNOWLEDGE_NO_VALID_INSIGHTS'],
      [{ text: '{"insights":[]}', end: 'max-tokens' }, 'KNOWLEDGE_OUTPUT_TRUNCATED'],
    ]
    const llm = scriptedLlm((call, index) => bad[index - 1]?.[0] ?? original(call))
    ctx.provide('llm', llm.runtime as never)
    ws.preferences.putPreferences({ knowledgeStrongModel: strong })
    const fiber = ctx.plugin(pluginMod, { maxAttempts: 1 })
    await fiber.await()
    const engine = ctx.werdenKnowledge as KnowledgeEngine
    for (const [, reason] of bad) {
      expect(engine.distill('t1').status).toBe('started')
      await engine.idle()
      expect(ws.knowledge.distillState('t1')).toMatchObject({ status: 'degraded', reason, insightsCreated: 0 })
      expect(engine.summary('t1')).toMatchObject({ degradedReason: reason, undistilledCardCount: 1, insightCount: 0 })
      expect(ws.knowledge.listThreads('t1')).toEqual([])
    }
    await fiber.dispose()
    expect(ctx.get('werdenKnowledge')).toBeUndefined()
    const retry = ctx.plugin(pluginMod)
    await retry.await()
    const resumed = ctx.werdenKnowledge as KnowledgeEngine
    expect(resumed.summary('t1').degradedReason).toBe('KNOWLEDGE_OUTPUT_TRUNCATED')
    expect(resumed.distill('t1').status).toBe('started')
    await resumed.idle()
    expect(ws.knowledge.distillState('t1')).toMatchObject({ status: 'done', insightsCreated: 1 })
    expect(resumed.summary('t1')).toMatchObject({ degradedReason: null, undistilledCardCount: 0 })
    const [stored] = ws.knowledge.listInsights({ topicId: 't1' })
    expect(ws.knowledge.listEvidence(stored!.insightId)[0]).toMatchObject({ anchorId: p.anchors[1], sourceKind: 'paper', stance: 'support' })
    expect(resumed.distill('t1', { force: true }).status).toBe('started')
    await resumed.idle()
    expect(ws.knowledge.distillState('t1')).toMatchObject({ status: 'done', insightsCreated: 0 }) // genuine deduplication
    await retry.dispose()
    expect(ctx.get('werdenKnowledgeIngest')).toBeUndefined()
  })

  it('searches full-length negations without overflowing the stored counter-evidence scope', async () => {
    const { ws } = await host()
    const p = seedPaper(ws, 'p1', 't1', ['Classifier-free guidance improves fidelity.'])
    ws.knowledge.upsertCard({ paperId: p.paperId, parseId: p.parseId, modelId: 'weak', doc: cardDoc(p.anchors) })
    const negations = Array.from({ length: 4 }, (_, i) => `${i}${'反'.repeat(199)}`)
    const search = vi.spyOn(ws.evidence, 'searchMaterials')
    const insight = { ...methodDraft('长检索条件'), kind: 'method', negations, support: [{ card: 0, claim: '支撑' }] }
    const llm = scriptedLlm(() => ({ text: JSON.stringify({ insights: [insight] }) }))
    const engine = new KnowledgeEngine(ws, new KnowledgeLlmRunner(() => llm.runtime, models()), () => undefined)
    engine.distill('t1')
    await engine.idle()
    expect(search.mock.calls.map(args => args[0])).toEqual(negations)
    search.mockRestore()
    expect(ws.knowledge.distillState('t1')).toMatchObject({ status: 'done', insightsCreated: 1 })
    const status = ws.knowledge.listInsights({ topicId: 't1' })[0]!.doc.counterEvidenceStatus
    expect(status.state).toBe('none-in-scope')
    expect(status.scope.length).toBeLessThanOrEqual(600)
    expect(status.scope).toContain('未检索到候选片段')
    await engine.dispose()
  })

  it('distinguishes a rolled-back write from a failed check after commit without exposing raw errors', async () => {
    const { ws } = await host()
    const p = seedPaper(ws, 'p1', 't1', ['Classifier-free guidance improves fidelity.', 'FID drops from 12.1 to 8.4 at 250 steps.'])
    ws.knowledge.upsertCard({ paperId: p.paperId, parseId: p.parseId, modelId: 'weak', doc: cardDoc(p.anchors) })
    const llm = scriptedLlm(researchModel({}))
    const engine = new KnowledgeEngine(ws, new KnowledgeLlmRunner(() => llm.runtime, models()), () => undefined)
    const fail = () => { throw new Error('private provider detail') }
    const write = vi.spyOn(ws.knowledge, 'markCardsDistilled').mockImplementationOnce(fail)
    engine.distill('t1')
    await engine.idle()
    write.mockRestore()
    expect(ws.knowledge.distillState('t1')).toMatchObject({ status: 'degraded', reason: 'KNOWLEDGE_STORE_FAILED', insightsCreated: 0 })
    expect(ws.knowledge.stats('t1')).toMatchObject({ undistilledCardCount: 1, insightCount: 0 })
    const check = vi.spyOn(ws.knowledge, 'recordCounterEvidence').mockImplementationOnce(fail)
    engine.distill('t1')
    await engine.idle()
    check.mockRestore()
    expect(ws.knowledge.distillState('t1')).toMatchObject({ status: 'degraded', reason: 'KNOWLEDGE_COUNTER_CHECK_FAILED', insightsCreated: 1 })
    expect(ws.knowledge.stats('t1')).toMatchObject({ undistilledCardCount: 0, insightCount: 1 })
    expect(ws.knowledge.listInsights({ topicId: 't1' })[0]!.doc.counterEvidenceStatus.state).toBe('not-searched')
    await engine.dispose()
  })

  it('falls back to the host default model and aborts a running distill on dispose without recording it', async () => {
    const { ctx, ws } = await host()
    const llm = scriptedLlm(call => call.system === DISTILL_SYSTEM ? { hang: true } : researchModel({})(call))
    ctx.provide('llm', llm.runtime as never)
    const p1 = seedPaper(ws, 'p1', 't1', ['Classifier-free guidance improves fidelity.', 'FID drops at 250 steps.'])
    const fiber = ctx.plugin(pluginMod, { distillThreshold: 1, distillDelayMs: 0 })
    await fiber.await()
    const engine = ctx.werdenKnowledge as KnowledgeEngine
    await new Promise(resolve => setTimeout(resolve, 5))
    await expect(ctx.werdenKnowledgeIngest!.condensePaper({ paperId: p1.paperId, parseId: p1.parseId, signal: new AbortController().signal })).resolves.toMatchObject({ status: 'done' })
    expect(llm.calls[0]).toMatchObject({ model: 'host-default' })
    expect(engine.distill('t1')).toEqual({ status: 'started', topicId: 't1' })
    expect(engine.summary('t1')).toMatchObject({
      distilling: true,
      distillProgress: { stage: 'preparing', step: 1, totalSteps: 3, cardCount: 1 },
    })
    expect(engine.distill('t1')).toEqual({ status: 'running', topicId: 't1' })
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(engine.summary('t1')).toMatchObject({
      distilling: true,
      distillProgress: { stage: 'distilling', step: 2, totalSteps: 3, cardCount: 1 },
    })
    expect(engine.distill('t1')).toEqual({ status: 'running', topicId: 't1' })
    await fiber.dispose()
    expect(engine.summary('t1').distillProgress).toBeNull()
    expect(llm.calls.find(c => c.system === DISTILL_SYSTEM)!.signal!.aborted).toBe(true)
    expect(ws.knowledge.distillState('t1')).toBeNull()
    expect(engine.distill('t1')).toEqual({ status: 'degraded', reason: 'KNOWLEDGE_DISABLED', topicId: 't1' })
    await expect(engine.condensePaper({ paperId: p1.paperId, parseId: p1.parseId, signal: new AbortController().signal })).resolves.toEqual({ status: 'degraded', reason: 'KNOWLEDGE_DISABLED', topicIds: ['t1'] })
    const owner = new AbortController()
    owner.abort(new Error('queue stopped'))
    await expect(engine.condensePaper({ paperId: p1.paperId, parseId: p1.parseId, signal: owner.signal })).rejects.toThrow('queue stopped')
  })

  it('reads auto-extract and session defaults from preferences (default on)', async () => {
    const { ws } = await host()
    const engine = new KnowledgeEngine(ws, new KnowledgeLlmRunner(() => undefined, models({})), () => undefined)
    ws.bindSession({ sessionId: 's1', topicId: 't1', presetId: 'werden-literature', title: '文献' })
    const binding = { sessionId: 's1', topicId: 't1', presetId: 'werden-literature' }
    expect(engine.autoExtractEnabled()).toBe(true)
    expect(engine.sessionEnabled(binding)).toBe(true)
    ws.preferences.putPreferences({ domainKnowledgeAutoExtract: false })
    expect(engine.autoExtractEnabled()).toBe(false)
    ws.setSessionContextOptions('s1', { domainKnowledge: false })
    expect(engine.sessionEnabled(binding)).toBe(false)
    expect(engine.summary('t1')).toMatchObject({ ready: true, cardCount: 0, degradedReason: 'KNOWLEDGE_LLM_UNAVAILABLE' })
    expect(engine.distill('t1')).toEqual({ status: 'idle', topicId: 't1' })
    await engine.dispose()
  })

  it('supports batch ids[] in werden_knowledge_inspect and compact bounded output.render', async () => {
    const { ws } = await host()
    const ins1 = ws.knowledge.createInsight({
      topicId: 't1', kind: 'method', confidence: 0.9,
      draft: methodDraft('Batch inspect test insight 1'),
    }).insight
    const ins2 = ws.knowledge.createInsight({
      topicId: 't1', kind: 'dead_end', confidence: 0.7,
      draft: { ...methodDraft('Batch inspect test dead-end 2'), revivalCondition: 'more data' },
    }).insight
    const tools = knowledgeTools({ ws, distill: () => ({ status: 'idle', topicId: 't1' }) }, { sessionId: 's1', topicId: 't1', presetId: 'werden-literature' })
    const inspectTool = tools.find(t => t.name === 'werden_knowledge_inspect')!
    const searchTool = tools.find(t => t.name === 'werden_knowledge_search')!
    const exec = { signal: new AbortController().signal } as Parameters<typeof inspectTool.execute>[1]

    const batchRes = (await inspectTool.execute({ ids: [ins1.insightId.slice(0, 8), ins2.insightId, 'missing-id'] }, exec)) as { items: Array<Record<string, unknown>> }
    expect(batchRes.items).toHaveLength(3)
    expect(batchRes.items[0]).toHaveProperty('insight')
    expect(batchRes.items[2]).toMatchObject({ id: 'missing-id', notFound: true })
    const rendered = inspectTool.output.render({ ids: [] }, batchRes as never) as Array<{ type: string; text: string }>
    expect(rendered[0]!.text).toContain('批量展开 3 条')
    expect(rendered[0]!.text).not.toContain('"insightId"')

    const searchRes = await searchTool.execute({ query: 'Batch inspect' }, exec)
    const searchRendered = searchTool.output.render({ query: 'Batch inspect' }, searchRes as never) as Array<{ type: string; text: string }>
    expect(searchRendered[0]!.text).toContain('知识检索「Batch inspect」')
    expect(searchRendered[0]!.text).not.toContain('"counterEvidence"')
  })

  it('resolves the async hostDefault startup race before condensePaper and surfaces/clears degradedReason honestly', async () => {
    let releaseCatalog!: (value: unknown) => void
    const { ctx, ws } = await host({
      catalog: () => new Promise(resolve => { releaseCatalog = resolve }),
    })
    const state: { failWith?: string } = {}
    const llm = scriptedLlm(researchModel(state))
    ctx.provide('llm', llm.runtime as never)
    const p1 = seedPaper(ws, 'race-p1', 't1', ['Classifier-free guidance improves sample fidelity.', 'FID drops from 12.1 to 8.4.'])
    const p2 = seedPaper(ws, 'race-p2', 't1', ['Distillation reduces sampling steps.', 'FID stays competitive at 8 steps.'])

    const fiber = ctx.plugin(pluginMod, { distillDelayMs: 0 })
    await fiber.await()
    const engine = ctx.werdenKnowledge as KnowledgeEngine
    const ingest = ctx.werdenKnowledgeIngest!

    // Call condensePaper immediately while hostDefault catalog() is still in flight — must NOT fail with KNOWLEDGE_LLM_UNAVAILABLE.
    const condensePromise = ingest.condensePaper({ paperId: p1.paperId, parseId: p1.parseId, signal: new AbortController().signal })
    await new Promise(resolve => setTimeout(resolve, 10))
    releaseCatalog({ default: { provider: 'scripted', model: 'host-default-late' } })
    await expect(condensePromise).resolves.toMatchObject({ status: 'done', topicIds: ['t1'] })
    expect(llm.calls[0]).toMatchObject({ model: 'host-default-late' })
    expect(engine.summary('t1').degradedReason).toBeNull()

    // Condense degradation (e.g. RATE_LIMIT / MISSING_CREDENTIAL) surfaces on both topic and global summary.
    state.failWith = 'MISSING_CREDENTIAL'
    await expect(ingest.condensePaper({ paperId: p2.paperId, parseId: p2.parseId, signal: new AbortController().signal }))
      .resolves.toMatchObject({ status: 'degraded', reason: 'MISSING_CREDENTIAL' })
    expect(engine.summary('t1').degradedReason).toBe('MISSING_CREDENTIAL')
    expect(engine.summary(null).degradedReason).toBe('MISSING_CREDENTIAL')

    // Once a paper condenses cleanly, degradedReason clears cleanly.
    state.failWith = undefined
    await expect(ingest.condensePaper({ paperId: p2.paperId, parseId: p2.parseId, signal: new AbortController().signal }))
      .resolves.toMatchObject({ status: 'done', topicIds: ['t1'] })
    expect(engine.summary('t1').degradedReason).toBeNull()
    expect(engine.summary(null).degradedReason).toBeNull()

    // Persisted ingest condense degradation survives a plugin restart so UI never sees a perpetual spinner.
    ws.materialIngest.enqueue({
      sourceId: p2.paperId,
      sourceKind: 'paper',
      blobSha256: 'a'.repeat(64),
      fileExt: '.pdf',
      byteSize: 1024,
      title: 'Paper race-p2',
    })
    ws.materialIngest.claim()
    ws.materialIngest.stageDone(p2.paperId, 'parsing', { extractor: 'mineru-precise', parseId: p2.parseId })
    ws.materialIngest.claim()
    ws.materialIngest.stageDone(p2.paperId, 'deriving')
    ws.materialIngest.claim()
    ws.materialIngest.stageDone(p2.paperId, 'embedding')
    ws.materialIngest.claim()
    ws.materialIngest.stageDone(p2.paperId, 'condensing', { condenseStatus: 'degraded', condenseReason: 'QUOTA' })

    await fiber.dispose()
    expect(ctx.get('werdenKnowledge')).toBeUndefined()

    const restarted = ctx.plugin(pluginMod, { distillDelayMs: 0 })
    await restarted.await()
    releaseCatalog({ default: { provider: 'scripted', model: 'host-default-late' } })
    await new Promise(resolve => setTimeout(resolve, 5))
    const resumedEngine = ctx.werdenKnowledge as KnowledgeEngine
    expect(resumedEngine.summary('t1').degradedReason).toBe('QUOTA')
    expect(resumedEngine.summary(null).degradedReason).toBe('QUOTA')

    await restarted.dispose()
    expect(ctx.get('werdenKnowledge')).toBeUndefined()
  })

  it('allocates reasoning-safe output token budgets for card extraction, distillation, and adversarial checking', async () => {
    const requestedMaxTokens: Record<string, number> = {}
    const { ctx, ws } = await host()
    const { runtime } = scriptedLlm(call => {
      if (call.system === CARD_SYSTEM) requestedMaxTokens.card = call.maxTokens ?? 0
      if (call.system === DISTILL_SYSTEM) requestedMaxTokens.distill = call.maxTokens ?? 0
      if (call.system === CHECK_SYSTEM) requestedMaxTokens.check = call.maxTokens ?? 0
      return researchModel({})(call)
    })
    ctx.provide('llm', runtime as never)
    ws.upsertTopic({ id: 't1', slug: 'diffusion', title: '扩散模型引导', phase: 'surveying', updatedAt: 0 })
    const p1 = seedPaper(ws, 'p1', 't1', ['FID drops from 12.1 to 8.4 at 250 steps.', 'Guidance below 20 steps fails.'])
    const p2 = seedPaper(ws, 'p2', 't1', ['Gains hold for 100 or more sampling steps.', 'Extra compute is 2x forward.'])
    const p3 = seedPaper(ws, 'p3', 't1', ['Negative finding: guidance below 20 steps hurts FID.', 'Additional ablation.'])
    const fiber = ctx.plugin(pluginMod, { distillDelayMs: 0, distillThreshold: 3 })
    await fiber.await()
    const ingest = ctx.get('werdenKnowledgeIngest') as { condensePaper: (input: { paperId: string; parseId: string; signal: AbortSignal }) => Promise<unknown> }
    for (const p of [p1, p2, p3]) {
      await ingest.condensePaper({ paperId: p.paperId, parseId: p.parseId, signal: new AbortController().signal })
    }
    const engine = ctx.werdenKnowledge as KnowledgeEngine
    await engine.runDistill('t1', true)
    expect(requestedMaxTokens.card).toBeGreaterThanOrEqual(4096)
    expect(requestedMaxTokens.distill).toBeGreaterThanOrEqual(16000)
    expect(requestedMaxTokens.check).toBeGreaterThanOrEqual(4096)
    await fiber.dispose()
    expect(ctx.get('werdenKnowledge')).toBeUndefined()
  })

  it('reports 3-stage distillProgress and emits knowledge-updated events immediately without race', async () => {
    const { ctx, ws } = await host()
    const p1 = seedPaper(ws, 'p1', 't1', ['Classifier-free guidance improves fidelity.', 'FID drops from 12.1 to 8.4 at 250 steps.'])
    ws.knowledge.upsertCard({ paperId: p1.paperId, parseId: p1.parseId, modelId: 'weak', doc: cardDoc(p1.anchors) })

    const observedStages: string[] = []
    const events: { type: string; payload: Record<string, unknown> }[] = []
    const origAppend = ws.appendEvent.bind(ws)
    vi.spyOn(ws, 'appendEvent').mockImplementation((type, payload) => {
      if (type === 'knowledge-updated') events.push({ type, payload: payload as Record<string, unknown> })
      return origAppend(type, payload)
    })

    const llm = scriptedLlm(call => {
      if (call.system === DISTILL_SYSTEM) {
        const snap = (ctx.werdenKnowledge as KnowledgeEngine).summary('t1')
        if (snap.distillProgress) observedStages.push(`${snap.distillProgress.stage}:${snap.distillProgress.step}/${snap.distillProgress.totalSteps}`)
      }
      if (call.system === CHECK_SYSTEM) {
        const snap = (ctx.werdenKnowledge as KnowledgeEngine).summary('t1')
        if (snap.distillProgress) observedStages.push(`${snap.distillProgress.stage}:${snap.distillProgress.checkedCount}/${snap.distillProgress.checkTotal}`)
      }
      return researchModel({})(call)
    })
    ctx.provide('llm', llm.runtime as never)
    ws.preferences.putPreferences({ knowledgeStrongModel: strong })
    const fiber = ctx.plugin(pluginMod, { distillDelayMs: 0 })
    await fiber.await()
    const engine = ctx.werdenKnowledge as KnowledgeEngine

    expect(engine.summary('t1').distillProgress).toBeNull()
    expect(engine.distill('t1')).toEqual({ status: 'started', topicId: 't1' })
    // Immediately observable synchronously after distill() returns — zero setTimeout(0) race.
    const immediate = engine.summary('t1')
    expect(immediate.distilling).toBe(true)
    expect(immediate.distillProgress).toMatchObject({ stage: 'preparing', step: 1, totalSteps: 3, cardCount: 1 })
    expect(engine.summary(null).distillProgress).toMatchObject({ stage: 'preparing', step: 1, totalSteps: 3 })

    await engine.idle()

    expect(observedStages[0]).toBe('distilling:2/3')
    expect(events.map(e => e.payload.phase).filter(Boolean)).toEqual(expect.arrayContaining(['preparing', 'distilling', 'checking', 'idle']))
    expect(engine.summary('t1')).toMatchObject({ distilling: false, distillProgress: null, insightCount: 1 })

    await fiber.dispose()
    expect(ctx.get('werdenKnowledge')).toBeUndefined()
  })

  it('reads the host default through ctx.modelController.catalog when sessionController has no modelCatalog', async () => {
    const catalog = vi.fn(async () => ({ default: { provider: 'scripted', model: 'host-default-mc' } }))
    const { ctx, ws } = await host({ modelControllerCatalog: catalog })
    const llm = scriptedLlm(researchModel({}))
    ctx.provide('llm', llm.runtime as never)
    const p1 = seedPaper(ws, 'mc-p1', 't1', ['Classifier-free guidance improves sample fidelity.', 'FID drops from 12.1 to 8.4.'])
    const fiber = ctx.plugin(pluginMod, { distillDelayMs: 0 })
    await fiber.await()
    await expect(ctx.werdenKnowledgeIngest!.condensePaper({ paperId: p1.paperId, parseId: p1.parseId, signal: new AbortController().signal }))
      .resolves.toMatchObject({ status: 'done' })
    expect(catalog).toHaveBeenCalled()
    expect(llm.calls[0]).toMatchObject({ model: 'host-default-mc' })
    await fiber.dispose()
    expect(ctx.get('werdenKnowledge')).toBeUndefined()
  })
})
