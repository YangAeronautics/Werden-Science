// Offline smoke for @werden-science/dsh-knowledge: a scripted host `ctx.llm` (H63 shape) drives
// card extraction -> topic distill -> counter-evidence check -> per-turn session index, with zero external inference.
// `node scripts/scripted-knowledge-model.mjs` runs against built `lib/index.js` files (run `pnpm run build` first).
// A real external model is EXTERNAL_REQUIRED and never simulated as a pass.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const papers = Object.freeze([
  { id: 'kp1', title: 'Guidance Scale Study', blocks: ['Classifier-free guidance improves sample fidelity at high guidance scale.', 'FID drops from 12.1 to 8.4 at 250 sampling steps.'] },
  { id: 'kp2', title: 'Guidance Reproduction', blocks: ['We reproduce guidance gains on ImageNet 128.', 'The gains hold for 100 or more sampling steps.'] },
  { id: 'kp3', title: 'Few Step Guidance', blocks: ['Few-step samplers revisit classifier-free guidance.', 'Ablation: low step counts show no gain when steps fall below 20.'] },
])

/**
 * Deterministic replies keyed on the plugin's own system instruction. The prompt's numbered excerpt and card
 * indices are parsed back, so an anchor or card the plugin did not offer can never be cited.
 */
export function knowledgeReply(system, prompt) {
  if (system.includes('科研文献分析助手')) {
    const title = /论文标题：(.+)/.exec(prompt)?.[1]
    assert(title, 'Card prompt lost the paper title')
    const offered = [...prompt.matchAll(/\[#(\d+)/g)].map(m => Number(m[1]))
    assert(offered.length >= 2, `Card prompt for ${title} offered fewer than two anchors`)
    return JSON.stringify({
      problem: `${title}：引导强度与采样保真度的关系`, keyResult: `${title} 报告的 FID 变化`, ablationSupportsBet: 'yes',
      negativeFindings: title.startsWith('Few') ? ['少于 20 步时没有收益'] : [], anchors: offered.slice(0, 2),
    })
  }
  if (system.includes('研究脉络与可证伪的领域洞察')) {
    const cards = Object.fromEntries([...prompt.matchAll(/\[卡片 (\d+)\] ([^（\n]+)/g)].map(m => [m[2].trim(), Number(m[1])]))
    const scale = cards['Guidance Scale Study'], repro = cards['Guidance Reproduction']
    assert(Number.isInteger(scale) && Number.isInteger(repro), 'Distill prompt is missing the expected cards')
    return '```json\n' + JSON.stringify({
      threads: [{ name: '引导强度', question: '引导系数如何影响保真度', papers: [{ card: scale, role: 'origin', note: '提出' }, { card: repro, role: 'advance', note: '复现' }],
        trendNote: { whatChanges: '引导系数变大', abandoned: '外部分类器引导', anomalies: ['低步数收益消失'], nextUnclaimed: ['自适应引导系数'] } }],
      insights: [{ kind: 'method', statement: '无分类器引导在高步数下稳定提升保真度', scope: '图像扩散模型', worksWhen: '采样步数不少于 50', cost: '推理需要两次前向',
        keywords: ['guidance'], negations: ['no gain when steps fall below'], confidence: 0.7,
        support: [{ card: scale, claim: '高引导下 FID 下降' }, { card: repro, claim: '复现了同样的提升' }] }],
    }) + '\n```'
  }
  if (system.includes('反例审查')) {
    const candidate = [...prompt.matchAll(/^\[(\d+)\] (.+)$/gm)].find(m => /below 20/.test(m[2]))
    return JSON.stringify({ verdicts: candidate ? [{ index: Number(candidate[1]), stance: 'contradict', claim: '少于 20 步时收益消失', condition: '采样步数 < 20' }] : [] })
  }
  throw new Error(`Unexpected knowledge prompt: ${system.slice(0, 60)}`)
}

/** A scripted `LlmRuntime`: one stream per call, an optional rate limit on the first call, no hidden retries. */
export function scriptedLlm(options = {}) {
  const calls = []
  let limited = false
  return {
    calls,
    runtime: {
      async prepareCall(config, _signal, configure) {
        const { provider, model, ...controls } = config
        const final = { provider, model, ...(configure ? configure(controls, { reasoning: { efforts: [{ id: 'minimal' }, { id: 'high' }] } }) : controls) }
        return {
          config: final,
          retryPolicy: { mode: 'normal', maxRetries: 2, retryableCodes: ['RATE_LIMIT'], initialDelayMs: 1, maxDelayMs: 20, jitterRatio: 0 },
          async *stream(request) {
            calls.push({ model: request.model, purpose: request.purpose, reasoningEffort: request.reasoningEffort })
            if (options.rateLimitFirst && !limited) {
              limited = true
              yield { type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: 'scripted rate limit', providerRetryAfterMs: 1 } } }
              return
            }
            if (options.failWith) {
              yield { type: 'finish', reason: { kind: 'error', failure: { code: options.failWith, message: `scripted ${options.failWith}` } } }
              return
            }
            const text = knowledgeReply(request.system ?? '', request.messages[0].content[0].text)
            yield { type: 'block-start', index: 0, blockType: 'text' }
            yield { type: 'text-delta', index: 0, text }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
}

/**
 * Runs one full cycle on an already-mounted workspace + agents + knowledge context and returns observed facts.
 * The caller owns the context lifetime.
 */
export async function runScriptedKnowledgeCycle(ctx, { topicId = 'kt' } = {}) {
  const ws = ctx.werdenWorkspace
  const ingest = ctx.werdenKnowledgeIngest
  const engine = ctx.werdenKnowledge
  assert(ingest && engine, 'werden-knowledge services are not provided')
  ws.upsertTopic({ id: topicId, slug: topicId, title: '扩散模型引导', phase: 'surveying', updatedAt: Date.now() })
  const statuses = []
  for (const paper of papers) {
    const row = ws.paperCatalog.import({ source: 'crossref', sourceId: paper.id, title: paper.title, authors: [], year: 2024, doi: null, arxiv: null, pmid: null, url: '' }, topicId)
    const parse = ws.evidence.saveParse({ paperId: row.paperId, parseId: `${paper.id}-parse`, quality: 'text-only', blocks: paper.blocks.map((text, i) => ({ text, kind: 'text', page: i + 1, bbox: null })) })
    statuses.push(await ingest.condensePaper({ paperId: row.paperId, parseId: parse.parseId, signal: AbortSignal.timeout(30_000) }))
  }
  ingest.onQueueIdle([topicId])
  await engine.idle()
  const insights = ws.knowledge.listInsights({ topicId })
  const evidence = insights.length ? ws.knowledge.listEvidence(insights[0].insightId) : []
  ws.bindSession({ sessionId: `${topicId}-session`, topicId, presetId: 'werden-literature', title: '文献', state: 'active' })
  const contributor = ctx.werdenAgents.listContextContributors().find(c => c.id === 'werden-knowledge')
  assert(contributor, 'werden-knowledge contributor is not registered')
  const binding = { sessionId: `${topicId}-session`, topicId, presetId: 'werden-literature' }
  return {
    statuses: statuses.map(s => s.status),
    summary: engine.summary(topicId),
    distill: ws.knowledge.distillState(topicId),
    threads: ws.knowledge.listThreads(topicId).map(t => t.name),
    insights: insights.map(i => ({ id: i.insightId, kind: i.kind, status: i.status, support: i.supportCount, contradict: i.contradictCount, counter: i.doc.counterEvidenceStatus.state })),
    contradiction: evidence.find(e => e.stance === 'contradict') ?? null,
    index: contributor.render(binding),
    tools: contributor.tools(binding).map(t => t.name),
  }
}

/** Shared assertions for the CLI and unit test, so both check the same contract. */
export function assertCycle(result) {
  assert.deepEqual(result.statuses, ['done', 'done', 'done'])
  assert.deepEqual(result.threads, ['引导强度'])
  assert.equal(result.insights.length, 1)
  assert.deepEqual(result.insights[0], { ...result.insights[0], kind: 'method', status: 'draft', support: 2, contradict: 1, counter: 'found' })
  assert.equal(result.contradiction?.sourceKind, 'paper')
  assert.equal(result.distill?.status, 'done')
  assert.equal(result.summary.cardCount, 3)
  assert.equal(result.summary.undistilledCardCount, 0)
  assert.match(result.index, /领域知识索引/)
  assert.ok(result.index.includes(result.insights[0].id.slice(0, 8)))
  assert.equal(result.tools.length, 5)
}

async function main() {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
  const lib = rel => pathToFileURL(join(root, rel, 'lib/index.js')).href
  const { Context } = await import(pathToFileURL(join(root, 'node_modules/@deepseek-ai/cordis/lib/index.mjs')).href).catch(() => import('@deepseek-ai/cordis'))
  const workspace = await import(lib('packages/core/workspace'))
  const agents = await import(lib('packages/core/agents'))
  const knowledge = await import(lib('packages/global/knowledge'))
  const dataRoot = mkdtempSync(join(tmpdir(), 'werden-knowledge-smoke-'))
  const ctx = new Context()
  const marks = []
  const mark = (id, status, detail = '') => { marks.push({ id, status, detail }); console.log(`${status.padEnd(18)} ${id}${detail ? ` — ${detail}` : ''}`) }
  try {
    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'knowledge-smoke' }) })
    ctx.provide('sessionController', {
      create: async r => r, state: async () => ({ running: false }), prompt: async () => ({ accepted: true }), cancel: async () => ({ ok: true }),
      events: async () => ({ records: [], hasMore: false }),
      modelCatalog: async () => ({ default: { provider: 'scripted', model: 'host-default' }, routableProviders: ['scripted'], groups: [], failures: [] }),
    })
    const llm = scriptedLlm({ rateLimitFirst: true })
    ctx.provide('llm', llm.runtime)
    await ctx.plugin(workspace, { dataRoot }).await()
    await ctx.plugin(agents).await()
    const fiber = ctx.plugin(knowledge, { distillDelayMs: 0 })
    await fiber.await()
    const result = await runScriptedKnowledgeCycle(ctx)
    assertCycle(result)
    mark('knowledge-cycle', 'PASS', `${result.summary.cardCount} cards, ${result.insights.length} insight, counter-evidence ${result.insights[0].counter}`)
    assert(llm.calls.every(c => c.purpose === 'werden-knowledge'), 'every call is tagged with the knowledge purpose')
    assert(llm.calls.some(c => c.reasoningEffort === 'minimal'), 'weak calls drop to the least reasoning effort')
    mark('rate-limit-retry', 'PASS', `${llm.calls.length} streams incl. one retried RATE_LIMIT`)
    await fiber.dispose()
    assert.equal(ctx.werdenAgents.listContextContributors().length, 0)
    mark('dispose-residue', 'PASS', 'contributor and services released')
    mark('live-external-model', 'EXTERNAL_REQUIRED', 'real ctx.llm extraction quality needs host credentials')
  } finally {
    await ctx.fiber.dispose()
    rmSync(dataRoot, { recursive: true, force: true })
  }
  if (marks.some(m => m.status === 'FAIL')) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(`FAIL               knowledge-smoke — ${error instanceof Error ? error.stack : String(error)}`); process.exitCode = 1 })
}
