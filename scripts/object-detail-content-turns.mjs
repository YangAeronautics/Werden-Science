// Deterministic tool selection only. Actual conversations, policy, roles, calls,
// stored values and audit results are owned by the isolated rc.5 host.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { basename, join } from 'node:path'
import { chunks, runScriptedScienceCycle } from './scripted-science-model.mjs'
import {
  candidates, catalogQuery, digest, diff, iteration, manuscriptText, prepareDataset, prepareExperiment,
  prepareFigure, prepareManuscript, scorecards, split, surveyInput,
} from './object-detail-content-fixture.mjs'

const text = value => ({ type: 'text', text: value })
const rendered = message => message.content.filter(b => b.type === 'text').map(b => b.text).join('\n')
const permitted = new Set([
  'werden_survey_report_write', 'werden_dataset_register', 'werden_experiment_record_run',
  'werden_experiment_register_result_table', 'werden_experiment_aggregate_table', 'werden_idea_upsert_candidates',
  'werden_domain_dispatch', 'werden_library_search', 'werden_idea_referee_submit', 'werden_report_to_supervisor',
  'werden_manuscript_propose_diffs',
])

export function nextBlock(plan, { messages, tools }) {
  let previous
  for (const [i, [name, data]] of plan.entries()) {
    assert(permitted.has(name), `Tool outside the test scenario: ${name}`)
    const id = `reading-${name}-${i}`
    const result = messages.findLast(m => m.role === 'tool' && m.toolCallId === id)
    if (result) {
      assert(!result.isError, `Tool ${name} failed: ${rendered(result).slice(0, 160)}`)
      previous = rendered(result)
      continue
    }
    assert(tools.some(tool => tool.name === name), `Not available to this role: ${name}`)
    return { type: 'tool-call', name, id, arguments: JSON.stringify(typeof data === 'function' ? data(previous) : data) }
  }
  return text('隔离阅读样本已登记；仅供测试。')
}

// Resolve only on committed session events (H28/H58/H62). Never use an LLM
// emission or a pending approval as a substitute for a successful tool/result.
async function runTurns(ctx, topicId, plans) {
  const { werdenWorkspace: ws, werdenAgents: agents } = ctx
  const completed = new Map()
  const listeners = new Map()
  const signal = AbortSignal.timeout(90000)
  let failure
  const fail = error => {
    failure ??= error
    for (const listener of listeners.values()) listener.reject(failure)
  }
  const abort = () => fail(new Error(`Host did not complete: ${[...listeners.keys()].join(', ')}`))
  signal.addEventListener('abort', abort, { once: true })
  const offStream = ctx.on('llm/stream', options => {
    try {
      if (failure) throw failure
      if (options.purpose) return chunks(text('Synthetic test session'), options.signal)
      const binding = ws.getBinding(options.sessionId)
      assert.equal(binding?.topicId, topicId)
      const plan = plans[binding.presetId]
      assert(plan, `Unexpected role: ${binding.presetId}`)
      return chunks(nextBlock(plan, options), options.signal)
    } catch (error) { fail(error); throw error }
  })
  const offEvents = ctx.on('session/event', (session, event) => {
    const binding = ws.getBinding(session.id)
    if (binding?.topicId !== topicId || !plans[binding.presetId]) return
    const role = binding.presetId
    try {
      if (event.type === 'approval/asked' || event.type === 'approval/decided') {
        throw Object.assign(new Error(`Native approval needed for ${role}; no decision was made`), { code: 'HUMAN_APPROVAL_REQUIRED' })
      }
      if (event.type === 'tool/result' && (event.data.error || event.data.message?.isError)) {
        throw new Error(`${role}/${event.data.message?.toolCallId}: ${event.data.error?.code ?? ''} ${rendered(event.data.message).slice(0, 220)}`)
      }
      if (event.type !== 'turn/end') return
      assert.equal(event.data.reason.kind, 'completed', `${role}: turn ended without completion`)
      const rows = session.snapshotEvents()
      const calls = rows.filter(row => row.type === 'tool/call')
      assert.deepEqual(calls.map(row => row.data.name), plans[role].map(([name]) => name), `Unexpected tool sequence for ${role}`)
      for (const call of calls) {
        const result = rows.find(row => row.seq > call.seq && row.type === 'tool/result' && row.data.message?.toolCallId === call.data.callId)
        assert(result && !result.data.error && !result.data.message.isError, `Missing receipt for ${call.data.name}`)
      }
      completed.set(role, { sessionId: session.id, tools: calls.map(row => row.data.name) })
      listeners.get(role)?.resolve()
    } catch (error) { fail(error) }
  }, { global: true })
  try {
    for (const role of Object.keys(plans)) {
      if (failure) throw failure
      if (completed.has(role)) continue
      const wait = Promise.withResolvers()
      listeners.set(role, wait)
      const start = async () => {
        if (role === 'werden-ideation-referee') return // dispatched by the actual author session
        const { sessionId } = await agents.ensureSession({ topicId, presetId: role, fresh: true }, signal)
        await ctx.sessionController.prompt({ sessionId, requestId: randomUUID(), mode: 'queue',
          content: [text(`隔离测试：${role} 按预设流程处理合成样本。不要代替研究者签字。`)] }, signal)
      }
      await Promise.all([wait.promise, start()])
      listeners.delete(role)
    }
    if (failure) throw failure
    const review = ws.getBinding(completed.get('werden-ideation-referee').sessionId)
    assert.equal(review.parentSessionId, completed.get('werden-ideation').sessionId)
    return Object.fromEntries(completed)
  } finally {
    offStream(); offEvents()
    signal.removeEventListener('abort', abort)
  }
}

export async function seedContent(ctx, root, makePdf) {
  assert.match(basename(root), /^werden-smoke-[\w-]+$/)
  const ws = ctx.werdenWorkspace
  assert.equal(realpathSync(ws.dataRoot), join(root, 'science'))
  assert.equal(ws.snapshot(undefined, true).topics.length, 0, 'Expected a new isolated science root')
  // Reuse the existing real import, PDF.js parse, job delivery and verified v1
  // report. Never manufacture an anchor, a human signature or an audit result.
  const source = await runScriptedScienceCycle(ctx, makePdf)
  const topicId = ws.getBinding(source.parent).topicId
  const anchor = ws.evidence.anchor(source.anchorId)
  assert.equal(anchor?.page, 1)
  const paper = ws.paperCatalog.get(anchor.paperId)
  const objects = {}
  const groups = [
    [['survey', '合成文献查证'], ['experiment', '合成周期对照'], ['figure', '周期图']],
    [['idea', '平滑与边界'], ['dataset', '周期样本'], ['manuscript', '阶段稿件']],
  ]
  for (const [i, group] of groups.entries()) {
    const q = ws.questionCanvas.upsertQuestion({ topicId, code: `Q${i + 1}`, title: i === 0 ? '测试 · 结果从何而来？' : '测试 · 如何复核？',
      what: '合成数据可追溯性', why: '验证隔离读路径', how: '真实领域登记', progress: '不代表真实科研成果' })
    for (const [kind, label] of group) {
      const title = `测试 · ${label}`
      const { id } = await ws.createObject(kind, topicId, { title })
      ws.questionCanvas.linkObjectToQuestion({ topicId, objectId: id, questionId: q.id, relation: 'informs' })
      objects[kind] = { id, title }
    }
  }
  const store = ws.objects
  const idea = objects.idea.id
  const priors = ['Smoothing', 'Differencing', 'Sampling'].map((name, i) => ws.paperCatalog.import({
    source: 'inbox', sourceId: `local-fixture-${i}`, title: `${catalogQuery}: ${name}`, authors: [], year: null,
    doi: null, arxiv: null, pmid: null, url: '',
  }, topicId))
  const plans = {
    'werden-literature': [surveyInput(source, anchor, objects.survey.id)],
    'werden-experiment': [await prepareDataset(store, objects.dataset.id), ...await prepareExperiment(store, objects.experiment.id)],
    'werden-manuscript': [await prepareManuscript(store, objects.manuscript.id, objects.experiment.id)],
    'werden-ideation': [
      ['werden_idea_upsert_candidates', { objectId: idea, expectedDraftRevision: 0, goal: '降低合成信号的周期估计偏差', candidates }],
      ['werden_domain_dispatch', { presetId: 'werden-ideation-referee', objectId: idea, task: '测试：仅比对隔离库中的三份合成题录，复核端点影响。' }],
    ],
    'werden-ideation-referee': [
      ['werden_library_search', { query: catalogQuery }],
      ['werden_idea_referee_submit', result => ({ objectId: idea, expectedDraftRevision: 1, scorecards: scorecards(priors, result) })],
      ['werden_idea_referee_submit', { objectId: idea, expectedDraftRevision: 2, iteration }],
      ['werden_report_to_supervisor', { status: 'progress', summary: '已登记一项待回应质疑，未选定胜出者。', artifacts: [] }],
    ],
  }
  let sessions
  try { sessions = await runTurns(ctx, topicId, plans) }
  catch (error) {
    if (error.code === 'HUMAN_APPROVAL_REQUIRED') return { status: 'EXTERNAL_REQUIRED', reason: error.code, approvalsAnswered: 0 }
    throw error
  }
  await prepareFigure(store, objects.figure.id, objects.experiment.id)
  const expDoc = JSON.parse(await store.read(objects.experiment.id, 'experiment.json'))
  const tableObjectId = expDoc.resultTables?.[0]?.tableObjectId
  assert(tableObjectId, 'werden_experiment_aggregate_table did not populate resultTables[0].tableObjectId')
  const tableQuestion = ws.questionCanvas.upsertQuestion({
    topicId, code: 'Q3', title: '测试 · 结果表聚合',
    what: '从实验结果表物化独立 table 对象', why: '验证 Batch 2 表格详情与溯源',
    how: '由 werden_experiment_aggregate_table 自动生成', progress: '不代表真实科研成果',
  })
  ws.questionCanvas.linkObjectToQuestion({ topicId, objectId: tableObjectId, questionId: tableQuestion.id, relation: 'informs' })
  objects.table = { id: tableObjectId, title: '测试序列周期均值' }
  const survey = await store.inspect(objects.survey.id)
  assert.equal(survey.currentVersion, 1)
  assert.equal(survey.provenance.sessionId, sessions['werden-literature'].sessionId)
  const dataset = JSON.parse(await store.read(objects.dataset.id, 'dataset.json'))
  assert.equal(dataset.splitManifest.scan.indexSha256, digest(split))
  const doc = JSON.parse(await store.read(objects.manuscript.id, 'manuscript.json'))
  const [pending] = doc.meaningRiskDiffs
  assert.equal(pending.decision, 'pending')
  assert.equal(pending.sourceSha256, digest(manuscriptText))
  assert.equal(manuscriptText.slice(pending.sourceStart, pending.sourceEnd), diff.before)
  assert.equal(await store.read(objects.manuscript.id, 'main.md'), manuscriptText)
  const pool = JSON.parse(await store.read(idea, 'idea.json'))
  assert.equal(pool.context.stage, 'iterating')
  assert.equal(pool.selected.length, 0)
  assert.equal(pool.iterations[0].candidateId, iteration.candidateId)
  return { objects, topicId, sessions, paperTitle: paper.title, anchorId: anchor.anchorId, parseId: source.parseId }
}
