// Test-only model wire: no business services, tool execution, or external network in scienceReply.
// The isolated rc.5 host owns request assembly, tool calls, session creation and inbox delivery.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile, realpath } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { hostAuthenticatedUrl } from './host-web-auth.mjs'

export const question = '请调研随附的测试论文：第 1 页对于证据版本说了什么？请给出可核查的报告。'
const task = '阅读授权的 scripted.pdf，按页引用原文，发布含出处的调研报告并回报主管。'
const quote = 'The cited observation belongs to one immutable version.'
const prefix = '主管总结（合成文献）'
const text = value => ({type:'text', text:value})
const messageText = m => m.content.filter(b => b.type === 'text').map(b => b.text).join('\n')
const idFor = name => 'science-' + name

// Native DSH model inputs carry output.render text, not execute()'s structured value.
function resultValue(name, body) {
  if (body.startsWith('{')) return JSON.parse(body)
  const capture = pattern => { const match = body.match(pattern); assert(match, `Unrecognized ${name} result: ${body.slice(0,160)}`); return match }
  switch (name) {
    case 'werden_paper_import': return { paper: { paperId: capture(/去重入库：([^\s]+)/)[1] } }
    case 'job_output': return { text: body }
    case 'werden_paper_fetch_fulltext':
    case 'werden_library_search': return { text: body }
    case 'werden_paper_parse': return { jobId: capture(/解析任务已(?:入队|存在)：([^\s]+)/)[1], nativeNotice: body.includes('当前会话已登记原生完成通知') ? 'attached' : 'unavailable' }
    case 'werden_paper_parse_status': return { jobId: capture(/^([^\s]+)/)[1], status: capture(/ · (completed|degraded|failed|running|queued) · /)[1], parseId: body.match(/parseId=([^\s]+)/)?.[1] }
    case 'werden_paper_read': {
      const [, parseId] = capture(/^([^\s]+) · /)
      const [, anchorId, page] = capture(/锚点：([^\s]+) \(p\.(\d+), /)
      return { parseId, text: body.split('\n').find(line => line === quote), anchors: [{anchorId,page:Number(page)}] }
    }
    case 'werden_survey_report_write': {
      const [, objectId, version] = capture(/报告 ([^/\s]+)\/[^：]+：已冻结版本 (\d+)/)
      assert(body.includes('通过出处核验 1 条'))
      return { objectId,currentVersion:Number(version) }
    }
    default: throw new Error(`Unrecognized ${name} tool result: ${body.slice(0,160)}`)
  }
}

export function scienceReply(role, {messages, tools = []}, objectId) {
  const user = messages.filter(m => m.role === 'user').map(messageText)
  const call = (name, args) => {
    assert(tools.some(t => t.name === name), `Model did not receive ${name}`)
    return {type:'tool-call', id:idFor(name), name, arguments:JSON.stringify(args)}
  }
  const result = name => {
    const row = messages.findLast(m => m.role === 'tool' && m.toolCallId === idFor(name))
    if (!row) return undefined
    const body = messageText(row)
    assert(!row.isError, `${name}: ${body.slice(0,300)}`)
    return resultValue(name,body)
  }
  if (role === 'supervisor') {
    assert(user.some(m => m.includes(question)), 'Supervisor did not see original question')
    const dispatched = result('werden_dispatch_session')
    if (!dispatched) return call('werden_dispatch_session',{presetId:'werden-literature', task, ...(objectId ? {objectId} : {})})
    assert.equal(dispatched.status, 'dispatched')
    const relay = user.findLast(m => m.includes('scripted-evidence:'))
    if (!relay) return text('已派发；等待文献分身回报。')
    // Never synthesize an ID from another session: the address and quote must arrive through the inbox.
    const address = relay.match(/werden:survey\/[\w-]+/)?.[0]
    assert(address && relay.includes(quote), 'Incomplete report in supervisor model input')
    return text(`${prefix}：${quote} 来源：${address}，第 1 页。`)
  }
  assert.equal(role,'literature'); assert(user.some(m => m.includes(task)), 'Worker did not see assignment')
  const imported = result('werden_paper_import')
  if (!imported) return call('werden_paper_import',{paper:{source:'crossref', sourceId:'synthetic-local-only', title:'Synthetic evidence fixture (not a publication)', authors:[], year:null, doi:null, arxiv:null, pmid:null, url:'https://example.invalid/scripted-fixture'}})
  const paperId = imported.paper?.paperId; assert(paperId)
  if (!result('werden_paper_fetch_fulltext')) return call('werden_paper_fetch_fulltext',{paperId,filename:'scripted.pdf'})
  const receipt = result('werden_paper_parse'); if (!receipt) return call('werden_paper_parse',{paperId})
  assert(receipt.jobId)
  assert.equal(receipt.nativeNotice,'attached')
  if (!result('werden_library_search')) return call('werden_library_search',{query:'Synthetic evidence fixture'})
  const native = user.find(line => line.includes('background job') && line.includes(receipt.jobId))
  if (!native) return text('已查验题录；等待后台解析通知。')
  const nativeId = native.match(/^background job (werden-paper-parse-[a-f0-9]{16}) /)?.[1]
  assert(nativeId && nativeId !== receipt.jobId)
  if (!result('job_output')) return call('job_output',{job_id:nativeId})
  const parse = result('werden_paper_parse_status'); if (!parse) return call('werden_paper_parse_status',{jobId:receipt.jobId})
  assert(['completed','degraded'].includes(parse.status) && parse.parseId); const read = result('werden_paper_read'); if (!read) return call('werden_paper_read',{parseId:parse.parseId})
  assert.equal(read.parseId,parse.parseId); assert.equal(read.text,quote); assert.equal(read.anchors[0].page,1)
  const md = `${read.text} [[cite:${read.anchors[0].anchorId}]]`
  const report = result('werden_survey_report_write'); if (!report) return call('werden_survey_report_write',{objectId,expectedDraftRevision:0, markdown:md})
  if (report.evidence) assert.equal(report.evidence[0].anchorId,read.anchors[0].anchorId)
  assert.equal(report.currentVersion,1)
  const address = `werden:survey/${report.objectId}`
  if (!result('werden_report_to_supervisor')) return call('werden_report_to_supervisor',{status:'completed',summary:`scripted-evidence: ${read.text} ${address}`, artifacts:[address]})
  return text('已回报主管。')
}

export async function* chunks(block, signal) {
  signal?.throwIfAborted()
  const tool = block.type === 'tool-call'
  yield {type:'block-start', index:0, blockType:block.type}
  yield tool ? {type:'tool-call-delta',index:0,id:block.id,name:block.name,argumentsDelta:block.arguments} : {type:'text-delta',index:0,text:block.text}
  yield {type:'block-end',index:0,block}
  yield {type:'usage',usage:{inputTokens:1,outputTokens:1}}
  yield {type:'finish',reason:{kind:tool ? 'tool-calls' : 'stop'}}
}

export async function runScriptedScienceCycle(ctx, makePdf) {
  const root = await realpath(process.cwd()); assert.match(basename(root),/^werden-smoke-[\w-]+$/)
  assert.equal(await realpath(ctx.profileContext.home),join(root,'dsh')); assert(!process.env.DEEPSEEK_API_KEY)
  const ws = ctx.werdenWorkspace, topicId = randomUUID(), calls = []
  let error
  await mkdir(join(root,'imports'),{recursive:true}); await writeFile(join(root,'imports','scripted.pdf'),makePdf(quote),{flag:'wx'})
  ws.upsertTopic({id:topicId,slug:'scripted',title:'模型调度测试',phase:'surveying',updatedAt:Date.now()})
  const { id: objectId } = await ctx.werdenObjects.create('survey',topicId)
  // Terminal waterfall handler: replace *only* the LLM boundary. Auxiliary calls also stay offline.
  const off = ctx.on('llm/stream', options => {
    try {
      if(options.purpose) return chunks(text('Scripted auxiliary reply'),options.signal)
      const binding = ws.getBinding(options.sessionId); assert.equal(binding?.topicId,topicId,'Unexpected session on isolated mock wire')
      const block = scienceReply(binding.presetId === 'werden-supervisor' ? 'supervisor' : 'literature',options,objectId)
      calls.push({sessionId:options.sessionId,action:block.name ?? 'assistant-text'})
      return chunks(block,options.signal)
    } catch (e) { error ??= e; throw e }
  })
  try {
    const {sessionId:parent} = await ctx.werdenAgents.ensureSession({topicId,presetId:'werden-supervisor'})
    const signal = AbortSignal.timeout(55000)
    await ctx.sessionController.prompt({sessionId:parent,requestId:randomUUID(),mode:'queue',content:[text(question)]},signal)
    const rows = id => ctx.agents.get(id)?.session.snapshotEvents() ?? []
    const transcript = id => rows(id).filter(e=>e.type==='assistant/message').map(e=>messageText(e.data.message))
    while (!transcript(parent).some(s=>s.startsWith(prefix))) {
      if(error) throw error
      assert(!signal.aborted,`No final supervisor message; model actions=${JSON.stringify(calls)}; parent events=${rows(parent).slice(-8).map(e=>e.type)}`)
      const child=ws.listBindings().find(b=>b.parentSessionId===parent)
      const parsed=child && ws.parseRequests.list(child)[0]
      assert.notEqual(parsed?.status,'failed',parsed?.reason ?? undefined)
      await delay(100)
    }
    const [worker,...others] = ws.listBindings().filter(b=>b.parentSessionId === parent); assert(worker); assert.equal(others.length,0)
    assert.equal(worker.presetId,'werden-literature'); assert.notEqual(worker.sessionId,parent)
    // Check durable host tool/call AND matching non-error tool/result; model emissions alone are not receipts.
    function receipts(id, names) {
      const events = rows(id); const requested = events.filter(e=>e.type==='tool/call'); assert.deepEqual(requested.map(e=>e.data.name),names)
      return Object.fromEntries(requested.map(e=>{
        const row=events.find(r=>r.seq>e.seq && r.type==='tool/result' && r.data.message?.toolCallId===e.data.callId)
        assert(row && !row.data.message.isError && !row.data.error,`Missing successful durable receipt: ${e.data.name}`)
        return [e.data.name,resultValue(e.data.name,messageText(row.data.message))]
      }))
    }
    const supervisor = receipts(parent,['werden_dispatch_session']); assert.equal(supervisor.werden_dispatch_session.sessionId,worker.sessionId)
    const r = receipts(worker.sessionId,['werden_paper_import','werden_paper_fetch_fulltext','werden_paper_parse','werden_library_search','job_output','werden_paper_parse_status','werden_paper_read','werden_survey_report_write','werden_report_to_supervisor'])
    const p = r.werden_paper_parse_status, read = r.werden_paper_read, report = r.werden_survey_report_write, address=`werden:survey/${report.objectId}`
    const workerRows = rows(worker.sessionId)
    const nativeNotices = id => rows(id).filter(e => e.type === 'user/message' && e.data.source?.kind === 'tool-jobs')
    const notices = nativeNotices(worker.sessionId)
    assert.equal(notices.length,1)
    assert.equal(nativeNotices(parent).length,0)
    const jobId = r.werden_paper_parse.jobId
    assert.equal(p.jobId,jobId)
    const durable = ws.parseRequests.listSettled(worker).find(row => row.jobId === jobId)
    assert.equal(durable?.parseId,p.parseId)
    assert.equal(ws.parseRequests.listSettled(worker).length,1)
    assert(messageText(notices[0].data).includes(jobId))
    const nativeJob = workerRows.find(e => e.type === 'job/registered' && e.data.label?.includes(jobId))
    assert(nativeJob,'Missing native job lifecycle registration')
    assert.notEqual(nativeJob.data.jobId,jobId)
    const nativeRead = workerRows.find(e => e.type === 'tool/call' && e.data.name === 'job_output')
    assert(nativeRead.seq > notices[0].seq)
    assert.deepEqual(JSON.parse(nativeRead.data.arguments),{job_id:nativeJob.data.jobId})
    assert.match(r.job_output.text,/completed/)
    const parseCall = workerRows.find(e => e.type === 'tool/call' && e.data.name === 'werden_paper_parse')
    assert.equal(nativeJob.data.toolCall?.callId,parseCall.data.callId)
    assert.equal(nativeJob.data.owner,worker.sessionId)
    const origin = ctx.webServer.getOrigin()
    const login = await fetch(hostAuthenticatedUrl(ctx, origin),{redirect:'manual',signal})
    const cookie = login.headers.getSetCookie()[0]?.split(';')[0]
    assert(login.status === 303 && cookie,'Isolated host did not issue owner credentials')
    const readThread = async id => {
      const response = await fetch(new URL(`/werden/api/sessions/${id}`,origin),{headers:{origin,cookie},redirect:'error',signal})
      assert.equal(response.status,200,'Owner workbench session snapshot failed')
      return response.json()
    }
    const thread = await readThread(worker.sessionId)
    assert.deepEqual(thread.messages.filter(row => row.parseNotice?.jobId === jobId).map(row => row.parseNotice),[{ jobId,nativeJobId:nativeJob.data.jobId }])
    assert.equal((await readThread(parent)).messages.some(row => row.parseNotice?.jobId === jobId),false)
    assert(workerRows.some(e => e.type === 'job/settled' && e.data.jobId === nativeJob.data.jobId),'Missing native settlement')
    const lookup = workerRows.find(e => e.type === 'tool/call' && e.data.name === 'werden_library_search')
    assert(workerRows.some(e => e.type === 'tool/result' && e.data.message?.toolCallId === lookup.data.callId))
    const readCall = workerRows.find(e => e.type === 'tool/call' && e.data.name === 'werden_paper_read')
    assert(readCall.seq > notices[0].seq)
    const relay = ws.getOperation(r.werden_report_to_supervisor.opId); assert.equal(relay.kind,'relay'); assert.equal(relay.status,'completed'); assert.equal(relay.payload.sessionId,parent)
    const stored = await ctx.werdenObjects.inspect(report.objectId)
    assert.equal(stored.currentVersion,1)
    assert.equal(stored.provenance.sessionId,worker.sessionId)
    assert.equal(await ctx.werdenObjects.read(report.objectId,'report.md',1),`${quote} [[cite:${read.anchors[0].anchorId}]]`)
    const summary=transcript(parent).find(s=>s.startsWith(prefix)); assert(summary.includes(address) && summary.includes(quote))
    return {model:'scripted (no external inference)',parent,worker:worker.sessionId,question,dispatchOp:supervisor.werden_dispatch_session.opId,workerTools:Object.keys(r),nativeNoticeCount:notices.length,jobId,relayOp:relay.opId,paperId:p.paperId,parseId:p.parseId,page:read.anchors[0].page,anchorId:read.anchors[0].anchorId,parseDegraded:p.degraded,parseReason:p.reason,address,version:report.currentVersion,summary}
  } finally {off()}
}
