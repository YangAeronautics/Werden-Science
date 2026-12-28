import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { hostAuthenticatedUrl } from './host-web-auth.mjs'

// Runs only inside the isolated profile launched by smoke-science-host. Replace the provider boundary,
// not the Session, Agent, Cordis scope, workspace, or insights storage.
async function* reply(signal, text = 'Synthetic research smoke reply') {
  signal.throwIfAborted()
  const block = { type: 'text', text }
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text: block.text }
  yield { type: 'block-end', index: 0, block }
  yield { type: 'usage', usage: { inputTokens: 9, outputTokens: 4, totalTokens: 13 } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

export async function checkInsightsCapture(ctx, science) {
  assert(!process.env.DEEPSEEK_API_KEY)
  const ws = ctx.werdenWorkspace
  const insights = ctx.get('werdenInsights')
  assert(insights, 'Insights service did not activate')
  const title = `private-topic-${randomUUID()}`
  const marker = `private-query-${randomUUID()}`
  const topicId = randomUUID()
  ws.upsertTopic({ id: topicId, slug: 'insights-smoke', title, phase: 'surveying', updatedAt: Date.now() })
  const { sessionId } = await ctx.werdenAgents.ensureSession({ topicId, presetId: 'werden-supervisor' })
  const ordinary = await ctx.sessionController.create({ cwd: science })
  const off = ctx.on('llm/stream', options => reply(options.signal))
  try {
    const signal = AbortSignal.timeout(30_000)
    for (const id of [sessionId, ordinary.sessionId]) {
      await ctx.sessionController.prompt({ sessionId: id, requestId: randomUUID(), mode: 'queue',
        content: [{ type: 'text', text: id === sessionId ? marker : 'ordinary unbound conversation' }] }, signal)
      while (!ctx.agents.get(id)?.session.snapshotEvents().some(e => e.type === 'turn/end')) await delay(50, undefined, { signal })
    }
    let trace
    while (!trace) {
      trace = insights.listTraces({ topicId }).find(row => row.sessionId === sessionId && row.totalTurns === 1)
      if (!trace) await delay(50, undefined, { signal })
    }
    const detail = insights.getTrace(trace.traceId)
    assert(detail.steps.some(step => step.kind === 'user' && step.payload?.text?.includes(marker)), 'Missing committed user input')
    assert(detail.steps.some(step => step.kind === 'assistant_text' && step.payload?.text?.includes('Synthetic research smoke reply')))
    assert(insights.stats().totalTokens >= 13)
    assert(!insights.listTraces().some(row => row.sessionId === ordinary.sessionId))
    const output = insights.exportDiagnostics({ topicId }, 'jsonl')
    for (const secret of [title, marker, topicId, sessionId, ordinary.sessionId]) assert(!output.content.includes(secret))
    return { boundTurn: true, recordedSteps: trace.totalSteps, unboundExcluded: true, tokenUsage: true, anonymous: true }
  } finally { off() }
}

// Script the model transport only. delegate_agent (unlike werden_dispatch_session) creates a
// RunStore row as well as a real managed child Session, so the deduplication test is not vacuous.
async function* toolReply(signal, name, args) {
  signal.throwIfAborted()
  const block = { type: 'tool-call', name, id: `smoke-${name}`, arguments: JSON.stringify(args) }
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id: block.id, name, argumentsDelta: block.arguments }
  yield { type: 'block-end', index: 0, block }
  yield { type: 'usage', usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 } }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

// Never return a raw model message, tool payload, task summary, credential or session identifier.
function turnReceipt(events, name) {
  const calls = events.filter(e => e.type === 'tool/call' && e.data.name === name)
  assert(calls.length <= 1, 'Duplicate native delegation tool call')
  const call = calls[0]
  if (!call) return
  const turn = call.data.turn
  const start = events.find(e => e.type === 'turn/start' && e.data.turn === turn && e.seq < call.seq)
  const end = events.find(e => e.type === 'turn/end' && e.data.turn === turn && e.seq > call.seq)
  if (!end) return
  assert(start && end.data.reason?.kind === 'completed', 'Native delegation turn did not complete')
  const within = events.filter(e => e.seq > start.seq && e.seq < end.seq && e.data.turn === turn)
  const result = within.find(e => e.type === 'tool/result' && e.seq > call.seq &&
    (e.data.message?.toolCallId ?? e.data.message?.source?.callId) === call.data.callId)
  assert(result && !result.data.error && !result.data.message?.isError, 'Missing successful native delegation tool receipt')
  const samples = within.filter(e => e.type === 'assistant/message').map(e => e.data.usage)
  assert(samples.length && samples.every(u => Number.isSafeInteger(u?.inputTokens) && Number.isSafeInteger(u?.outputTokens)),
    'Missing committed model usage')
  return { turn, startedAt: start.time, durationMs: end.time - start.time, runId: result.data.meta?.runId,
    tokensIn: samples.reduce((sum, u) => sum + u.inputTokens, 0), tokensOut: samples.reduce((sum, u) => sum + u.outputTokens, 0) }
}

export function verifyContributionLedger(metrics, parent, worker, run, parentEvents, workerEvents) {
  const delegation = turnReceipt(parentEvents, 'delegate_agent')
  const report = turnReceipt(workerEvents, 'werden_report_to_supervisor')
  assert(delegation && report, 'Missing committed native delegate or report turn')
  assert(parent.state === 'active' && worker.state === 'active' && parent.sessionId !== worker.sessionId &&
    worker.parentSessionId === parent.sessionId && worker.topicId === parent.topicId &&
    parent.presetId === 'werden-supervisor' && worker.presetId === 'werden-literature', 'Native delegation binding mismatch')
  assert(run?.runtime === 'dsh-native' && run.runId && run.runId === delegation.runId && run.sessionId === worker.sessionId &&
    run.agentId === worker.presetId && run.status === 'completed', 'Missing persisted native run')
  const ledger = metrics?.ledger
  assert(ledger?.degraded === false && ledger.truncated === false && Array.isArray(ledger.rows), 'Owner ledger is unavailable or partial')
  assert(metrics.totalRuns === ledger.rows.length, 'Ledger count differs from owner totals')
  assert(!ledger.rows.some(row => row.id === `run:${run.runId}`), 'Delegation counted as a turn and a run')
  for (const [binding, receipt] of [[parent, delegation], [worker, report]]) {
    const matches = ledger.rows.filter(row => row.id === `turn:${binding.sessionId}:${receipt.turn}`)
    assert(matches.length === 1, 'Expected exactly one ledger row per native tool turn')
    const [row] = matches
    assert(row.sessionId === binding.sessionId && row.agentId === binding.presetId && row.topicId === binding.topicId &&
      row.status === 'completed' && row.startedAt === receipt.startedAt && row.durationMs === receipt.durationMs &&
      row.tokensIn === receipt.tokensIn && row.tokensOut === receipt.tokensOut, 'Owner ledger does not match the committed turn')
  }
  const children = ledger.rows.filter(row => row.sessionId === worker.sessionId)
  assert(children.length === 1 && children[0].parentAgentId === parent.presetId, 'Expected one attributed native child turn')
  return { ownerRoute: true, matchedNativeTurns: 2, delegatedRunCountedOnce: true, usageMatchesHost: true }
}

export async function checkContributionLedger(ctx, owner) {
  assert(!process.env.DEEPSEEK_API_KEY)
  const ws = ctx.werdenWorkspace, topicId = randomUUID()
  ws.upsertTopic({ id: topicId, slug: 'ledger-smoke', title: 'Ledger fixture', phase: 'surveying', updatedAt: Date.now() })
  const parent = await ctx.werdenAgents.ensureSession({ topicId, presetId: 'werden-supervisor' })
  const signal = AbortSignal.timeout(35_000)
  const requested = new Set()
  const off = ctx.on('llm/stream', options => {
    if (options.purpose || requested.has(options.sessionId)) return reply(options.signal)
    const binding = ws.getBinding(options.sessionId)
    assert(binding?.topicId === topicId, 'Unrelated session on ledger model wire')
    requested.add(options.sessionId)
    const supervisor = binding.sessionId === parent.sessionId
    const name = supervisor ? 'delegate_agent' : 'werden_report_to_supervisor'
    assert(options.tools?.some(t => t.name === name), 'Required native delegation tool unavailable')
    return toolReply(options.signal, name, supervisor
      ? { agentId: 'werden-literature', task: 'Acknowledge the synthetic ledger fixture.' }
      : { status: 'completed', summary: 'Synthetic fixture acknowledged.', artifacts: [] })
  })
  try {
    await ctx.sessionController.prompt({ sessionId: parent.sessionId, requestId: randomUUID(), mode: 'queue',
      content: [{ type: 'text', text: 'Delegate a synthetic ledger check.' }] }, signal)
    const events = id => ctx.agents.get(id)?.session.snapshotEvents() ?? []
    const insights = ctx.get('werdenInsights')
    assert(insights, 'Missing Insights service')
    // Committed event delivery is asynchronous. Wait for both confirmed turn boundaries in
    // the local collector, not for the owner response to superficially contain any two rows.
    for (;;) {
      const parentEvents = events(parent.sessionId)
      const delegation = turnReceipt(parentEvents, 'delegate_agent')
      const run = delegation?.runId && ws.runs.get(delegation.runId)
      const worker = run?.sessionId && ws.getBinding(run.sessionId)
      const workerEvents = worker ? events(worker.sessionId) : []
      const report = turnReceipt(workerEvents, 'werden_report_to_supervisor')
      if (delegation && report) {
        const traces = insights.listTraces({ topicId })
        const captured = (binding, turn) => traces.some(t => t.sessionId === binding.sessionId && insights.hasTurn(t.traceId, turn))
        if (captured(parent, delegation.turn) && captured(worker, report.turn)) {
          return verifyContributionLedger(await owner('dossier/metrics'), parent, worker, run, parentEvents, workerEvents)
        }
      }
      await delay(50, undefined, { signal })
    }
  } finally { off() }
}

export async function checkNativeAnalyst(ctx, profileDir) {
  assert(!process.env.DEEPSEEK_API_KEY)
  const mod = await import(pathToFileURL(join(profileDir, 'node_modules/@werden-science/dsh-insights/lib/index.js')).href)
  const runner = await mod.createNativeRunner(ctx)
  const signal = AbortSignal.timeout(45_000)
  const host = ctx.get('sessionController')
  const before = (await host.modelCatalog()).default
  let analystId, scopeIssue
  const off = ctx.on('llm/stream', options => {
    if (options.purpose) return reply(options.signal)
    try {
      const agent = ctx.agents.get(options.sessionId)
      assert.equal(agent.session.header.agentPreset, 'werden-insight-analyst')
      analystId = options.sessionId
      assert.deepEqual((options.tools ?? []).map(tool => tool.name), [])
      assert(!ctx.werdenWorkspace.getBinding(analystId, true))
    } catch (error) { scopeIssue = error; throw error }
    return reply(options.signal)
  })
  try {
    const outcome = await runner.run('You review supplied test data without tools.', 'Synthetic review input.', signal, await runner.route())
    if (scopeIssue) throw scopeIssue
    assert(analystId)
    assert.equal(outcome.text, 'Synthetic research smoke reply')
    assert.equal(outcome.tokenCost, 13)
    assert(!ctx.agents.get(analystId))
    assert(ctx.workspaceRegistry.archivedSessionIds.includes(analystId))
    assert(!ctx.workspaceRegistry.list().some(workspace => workspace.sessionIds.includes(analystId)))
    assert(!ctx.werdenWorkspace.listBindings(true).some(row => row.sessionId === analystId))
    assert(!ctx.get('werdenInsights').listTraces().some(row => row.sessionId === analystId))
    assert.deepEqual((await host.modelCatalog()).default, before)
    return { nativePreset: true, tools: 0, archived: true, noBinding: true, noCapture: true, defaultUnchanged: true }
  } finally { off(); await runner.dispose() }
}

export async function checkAnalystSuggestions(ctx) {
  const service = ctx.get('werdenInsights')
  assert(service)
  const [trace] = service.listTraces()
  assert(trace && trace.totalSteps > 0)
  const suggestions = ['skill', 'preset', 'tool', 'plugin_design'].map((targetKind, index) => ({
    targetKind, targetKey: ['review-demo', 'werden-supervisor', 'research-tool', 'research-plugin'][index], actionKind: 'improve',
    title: 'Synthetic recommendation', summary: 'Improve clarity of the research workflow.', rationale: 'The cited step is included in the review window.',
    confidence: 0.93, evidence: [{ traceId: trace.traceId, stepNo: trace.totalSteps }],
  }))
  const off = ctx.on('llm/stream', options => reply(options.signal, options.purpose ? '' : JSON.stringify(suggestions)))
  try {
    assert.equal(service.analysisEnabled, false)
    assert.deepEqual(await service.review('macro'), { state: 'disabled' })
    await service.setAnalysisEnabled(true)
    const receipt = await service.review('macro')
    assert.deepEqual(receipt, { state: 'completed', accepted: 4 })
    assert.deepEqual(service.listSuggestions().map(s => s.targetKind).sort(), ['plugin_design', 'preset', 'skill', 'tool'])
    return { defaultOff: true, manualOptIn: true, evidenceBackedVariants: 4 }
  } finally { off(); await service.setAnalysisEnabled(false) }
}

export async function checkInsightsPage(ctx, load, executablePath) {
  const mod = await load('playwright-core')
  const { chromium } = mod.default ?? mod
  const browser = await chromium.launch({ executablePath, headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, acceptDownloads: true })
    page.setDefaultTimeout(18_000)
    await page.goto(hostAuthenticatedUrl(ctx))
    const entry = page.locator('[data-werden-entry]')
    await entry.waitFor()
    for (const [text, name] of [[/预览版|preview/i, /继续|continue/i], [/添加 API Key|add api key/i, /关闭|close/i]]) {
      const button = page.getByRole('dialog').filter({ hasText: text }).getByRole('button', { name })
      if (await button.waitFor({ timeout: 4000 }).then(() => true, () => false)) await button.click()
    }
    await entry.click()
    const workbench = page.locator('[data-werden-ui]')
    await workbench.getByRole('button', { name: '科研能力库', exact: true }).click()
    await workbench.getByRole('radio', { name: '轨迹洞察', exact: true }).click()
    await workbench.getByText('近 30 天轨迹', { exact: true }).waitFor()
    await workbench.getByText(/private-topic-/).waitFor()
    const items = workbench.locator('[data-slot="investigation-items"]')
    const first = items.locator('li').first()
    await first.getByRole('button', { name: /置顶：/ }).click()
    await first.getByRole('button', { name: /置顶：/, pressed: true }).waitFor()
    await first.getByRole('button').first().click()
    await workbench.getByText(/#\d+ · 用户消息/).waitFor()
    const search = workbench.getByRole('searchbox', { name: '搜索记录' })
    await search.fill('no-matching-insight-fixture')
    await workbench.getByText('没有匹配的记录', { exact: true }).waitFor()
    await search.fill('')
    await items.waitFor()
    const [download] = await Promise.all([
      page.waitForEvent('download'), workbench.getByRole('button', { name: '导出匿名诊断包', exact: true }).click(),
    ])
    assert.equal(download.suggestedFilename(), 'werden-anonymous-diagnostics.jsonl')
    const stream = await download.createReadStream()
    let diagnostic = ''
    for await (const chunk of stream) diagnostic += chunk.toString()
    assert(!diagnostic.includes('private-topic-') && !diagnostic.includes('private-query-'))
    await workbench.getByRole('button', { name: '打开用户菜单' }).click()
    await workbench.locator('[data-slot="research-user-menu-settings"]').click()
    await workbench.getByText('轨迹与洞察', { exact: true }).click()
    const capture = workbench.getByRole('checkbox', { name: '记录科研会话轨迹' })
    await capture.uncheck()
    await workbench.getByRole('button', { name: '保存设置', exact: true }).click()
    await workbench.getByText(/已保存本地设置/).waitFor()
    assert.equal(ctx.get('werdenInsights').settings.captureEnabled, false)
    await workbench.getByRole('button', { name: '清空本地轨迹', exact: true }).click()
    assert(ctx.get('werdenInsights').stats().traces > 0)
    await workbench.getByRole('button', { name: '确认清空', exact: true }).click()
    await workbench.getByText(/已清空 1 条本地轨迹/).waitFor()
    assert.equal(ctx.get('werdenInsights').stats().traces, 0)
    await workbench.getByRole('button', { name: '关闭设置窗', exact: true }).click()
    await workbench.getByRole('button', { name: '返回 DSH', exact: true }).click()
    await entry.waitFor()
    assert.equal(await workbench.count(), 0)
    return { browser: browser.version(), panel: true, anonymousDownload: true, capturePause: true, clearRequiresConfirmation: true, residue: 0 }
  } catch (error) {
    // Print selector/step failure ahead of Chromium teardown, which can hang on Windows.
    console.error('Insights browser assertion failed:', error.message)
    throw error
  } finally { await browser.close() }
}
