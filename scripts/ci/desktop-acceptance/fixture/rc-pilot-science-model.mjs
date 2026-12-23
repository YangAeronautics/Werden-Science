// Deterministic offline scripted model for the rc-pilot acceptance path.
// It exercises real host sessions/tools and the researcher-decision approval cards:
//   minimal literature/report flow, allow one research gap, deny another.
// No external model, network, or business code runs here.
import assert from 'node:assert/strict'

export const question = '请调研随附的测试论文：第 1 页对于证据版本说了什么？请给出可核查的报告。'
export const continueMarker = 'RC_PILOT_CONTINUE_AFTER_G1'
export const quote = 'The cited observation belongs to one immutable version.'
export const supervisorPrefix = '主管总结（合成文献）'
const task = '阅读授权的 scripted.pdf，按页引用原文，发布含出处的调研报告并回报主管；按流程提交研究空白确认。'

const text = (value) => ({ type: 'text', text: value })
const messageText = (m) => m.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n')
const ID = {
  dispatch: 'science-dispatch',
  import: 'science-import',
  fetch: 'science-fetch',
  parse: 'science-parse',
  search: 'science-search',
  jobOutput: 'science-job-output',
  parseStatus: 'science-parse-status',
  read: 'science-read',
  report: 'science-report',
  gap1: 'science-gap-g1',
  gap2: 'science-gap-g2',
  relay: 'science-relay',
}

function surveyDocument(paperId, parseId, anchorId) {
  return {
    schemaVersion: 1,
    brief: {
      mode: 'fishing',
      domain: 'Synthetic evidence fixture',
      researchQuestions: [{ id: 'q1', question: 'What does the synthetic evidence report?' }],
    },
    cognition: {
      taxonomy: {
        axes: [{ name: 'Page', values: ['p1'] }],
        branches: [{
          id: 'b1', name: 'Synthetic PDF branch', definition: 'Real local PDF.js parsed fixture',
          mechanismSummary: 'Local PDF.js text fallback', limitations: 'Text-only, no layout boxes', paperIds: [paperId],
        }],
        milestones: [], emptyCells: [], straddlers: [],
      },
      comparison: {
        fields: [{ key: 'metric', label: 'Metric', description: 'Synthetic evidence metric' }],
        rows: [{
          targetId: 'b1', targetKind: 'branch', label: 'Synthetic PDF branch',
          values: { metric: { text: 'Reported in the parsed page', status: 'reported', anchorId } },
        }],
      },
      insights: {
        consensus: [{
          id: 'c1', claim: 'The parsed fixture page reports one immutable observation.',
          paperIds: [paperId], anchorIds: [anchorId], strength: 'moderate',
        }],
        contradictions: [],
        opportunities: [
          {
            id: 'g1', kind: 'validated_gap', title: 'Gap Allow Candidate',
            statement: 'A validated synthetic gap to be confirmed by the researcher.',
            origin: 'unexamined_premise', whyItMatters: 'Exercises the researcher approval allow path.',
            validation: {
              altPhrasingsSearched: ['immutable evidence', 'evidence version', 'cited observation'],
              recentVenuesChecked: true, arxivChecked: true,
              evidenceOfAbsence: 'Synthetic offline absence check; not a real literature search.',
              confidence: 'low',
            },
            ownership: 'ai_suggested',
          },
          {
            id: 'g2', kind: 'sub_question', title: 'Gap Deny Candidate',
            statement: 'A candidate synthetic sub-question to be rejected by the researcher.',
            origin: 'empty_cell', whyItMatters: 'Exercises the researcher approval deny path.',
            ownership: 'ai_suggested',
          },
        ],
      },
    },
    papers: [{ paperId, role: 'seminal', readDepth: 'fulltext', branchId: 'b1', takeaway: 'Single parsed page anchor.' }],
    questionEvidence: [{
      questionId: 'q1', conditions: ['synthetic single-page PDF'],
      support: [{ anchorId, paperId, parseId }], oppose: [], contradictionIds: [], opportunityIds: ['g1', 'g2'],
    }],
    citationAudit: { unverifiedCiteCount: 42 }, // server must overwrite this with its audit
  }
}

// Native DSH model inputs carry output.render text, not execute()'s structured value.
function resultValue(name, body) {
  if (body.startsWith('{')) return JSON.parse(body)
  const capture = (pattern) => { const match = body.match(pattern); assert(match, `Unrecognized ${name} result: ${body.slice(0, 200)}`); return match }
  switch (name) {
    case 'werden_paper_import': return { paper: { paperId: capture(/去重入库：([^\s]+)/)[1] } }
    case 'job_output':
    case 'werden_paper_fetch_fulltext':
    case 'werden_library_search': return { text: body }
    case 'werden_paper_parse': return {
      jobId: capture(/解析任务已(?:入队|存在)：([^\s]+)/)[1],
      nativeNotice: body.includes('当前会话已登记原生完成通知') ? 'attached' : 'unavailable',
    }
    case 'werden_paper_parse_status': return {
      jobId: capture(/^([^\s]+)/)[1],
      status: capture(/ · (completed|degraded|failed|running|queued) · /)[1],
      parseId: body.match(/parseId=([^\s]+)/)?.[1],
    }
    case 'werden_paper_read': {
      const [, parseId] = capture(/^([^\s]+) · /)
      const [, anchorId, page] = capture(/锚点：([^\s]+) \(p\.(\d+), /)
      return { parseId, text: body.split('\n').find((line) => line === quote), anchors: [{ anchorId, page: Number(page) }] }
    }
    case 'werden_survey_report_write': {
      const [, objectId, version, draftRevision] = capture(/报告 ([^/\s]+)\/[^：]+：已冻结版本 (\d+)[，,]\s*草稿修订 (\d+)/)
      return { objectId, currentVersion: Number(version), draftRevision: Number(draftRevision) }
    }
    case 'werden_survey_confirm_gap': {
      const [, decisionId, status] = capture(/研究空白提案 ([^：]+)：([^。\s]+)。/)
      return { decisionId, status }
    }
    case 'werden_report_to_supervisor': return { text: body }
    default: throw new Error(`Unrecognized ${name} tool result: ${body.slice(0, 200)}`)
  }
}

export function scienceReply(role, { messages, tools = [] }, objectId) {
  const user = messages.filter((m) => m.role === 'user').map(messageText)
  const hasTool = (name) => assert(tools.some((t) => t.name === name), `Model did not receive ${name}`)
  const call = (name, args, id) => {
    hasTool(name)
    return { type: 'tool-call', id, name, arguments: JSON.stringify(args) }
  }
  const result = (id, name) => {
    const row = messages.findLast((m) => m.role === 'tool' && m.toolCallId === id)
    if (!row) return undefined
    const body = messageText(row)
    assert(!row.isError, `${name}: ${body.slice(0, 300)}`)
    return resultValue(name, body)
  }

  if (role === 'supervisor') {
    assert(user.some((m) => m.includes(question)), 'Supervisor did not see original question')
    const dispatched = result(ID.dispatch, 'werden_dispatch_session')
    if (!dispatched) return call('werden_dispatch_session', { presetId: 'werden-literature', task, ...(objectId ? { objectId } : {}) }, ID.dispatch)
    assert.equal(dispatched.status, 'dispatched')
    const relay = user.findLast((m) => m.includes('scripted-evidence:'))
    if (!relay) return text('已派发；等待文献分身回报。')
    // Never synthesize an ID from another session: the address must arrive through the inbox.
    const address = relay.match(/werden:survey\/[\w-]+/)?.[0]
    assert(address && relay.includes(quote), 'Incomplete report in supervisor model input')
    return text(`${supervisorPrefix}：${quote} 来源：${address}，第 1 页。`)
  }

  assert.equal(role, 'literature')
  assert(user.some((m) => m.includes(task)), 'Worker did not see assignment')

  const imported = result(ID.import, 'werden_paper_import')
  if (!imported) return call('werden_paper_import', {
    paper: {
      source: 'crossref', sourceId: 'rc-pilot-synthetic-local-only',
      title: 'Synthetic evidence fixture (not a publication)', authors: [], year: null, doi: null, arxiv: null, pmid: null,
      url: 'https://example.invalid/rc-pilot-scripted-fixture',
    },
  }, ID.import)
  const paperId = imported.paper?.paperId
  assert(paperId, 'paperId missing')

  if (!result(ID.fetch, 'werden_paper_fetch_fulltext')) return call('werden_paper_fetch_fulltext', { paperId, filename: 'scripted.pdf' }, ID.fetch)
  const receipt = result(ID.parse, 'werden_paper_parse')
  if (!receipt) return call('werden_paper_parse', { paperId }, ID.parse)
  assert(receipt.jobId)
  assert.equal(receipt.nativeNotice, 'attached')

  if (!result(ID.search, 'werden_library_search')) return call('werden_library_search', { query: 'Synthetic evidence fixture' }, ID.search)
  const native = user.find((line) => line.includes('background job') && line.includes(receipt.jobId))
  if (!native) return text('已查验题录；等待后台解析通知。')
  const nativeId = native.match(/^background job (werden-paper-parse-[a-f0-9]{16}) /)?.[1]
  assert(nativeId && nativeId !== receipt.jobId, 'Missing native parse job id')
  if (!result(ID.jobOutput, 'job_output')) return call('job_output', { job_id: nativeId }, ID.jobOutput)

  const parse = result(ID.parseStatus, 'werden_paper_parse_status')
  if (!parse) return call('werden_paper_parse_status', { jobId: receipt.jobId }, ID.parseStatus)
  assert(['completed', 'degraded'].includes(parse.status) && parse.parseId, `parse not terminal: ${JSON.stringify(parse)}`)

  const read = result(ID.read, 'werden_paper_read')
  if (!read) return call('werden_paper_read', { parseId: parse.parseId }, ID.read)
  assert.equal(read.parseId, parse.parseId)
  assert.equal(read.text, quote)
  assert.equal(read.anchors[0].page, 1)
  const anchorId = read.anchors[0].anchorId
  const address = `werden:survey/${objectId}`
  const markdown = `${read.text} [[cite:${anchorId}]]`

  const report = result(ID.report, 'werden_survey_report_write')
  if (!report) return call('werden_survey_report_write', {
    objectId, expectedDraftRevision: 0, markdown, document: surveyDocument(paperId, parse.parseId, anchorId),
  }, ID.report)
  assert.equal(report.currentVersion, 1)
  assert.ok(Number.isSafeInteger(report.draftRevision), 'report draftRevision missing')

  const g1 = result(ID.gap1, 'werden_survey_confirm_gap')
  if (!g1) return call('werden_survey_confirm_gap', {
    objectId, expectedDraftRevision: report.draftRevision, gapId: 'g1', decision: 'user_confirmed',
  }, ID.gap1)
  assert.equal(g1.status, 'pending')

  if (!user.some((m) => m.includes(continueMarker))) return text('等待研究者确认研究空白 g1。')

  const g2 = result(ID.gap2, 'werden_survey_confirm_gap')
  if (!g2) return call('werden_survey_confirm_gap', {
    objectId, expectedDraftRevision: report.draftRevision + 1, gapId: 'g2', decision: 'rejected',
  }, ID.gap2)
  assert.equal(g2.status, 'pending')

  if (!result(ID.relay, 'werden_report_to_supervisor')) return call('werden_report_to_supervisor', {
    status: 'completed', summary: `scripted-evidence: ${read.text} ${address}`, artifacts: [address],
  }, ID.relay)
  return text('已回报主管。')
}

export async function* chunks(block, signal) {
  signal?.throwIfAborted()
  const tool = block.type === 'tool-call'
  yield { type: 'block-start', index: 0, blockType: block.type }
  yield tool
    ? { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
    : { type: 'text-delta', index: 0, text: block.text }
  yield { type: 'block-end', index: 0, block }
  yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
  yield { type: 'finish', reason: { kind: tool ? 'tool-calls' : 'stop' } }
}
