import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { createCollector, type HostEvent } from '../src/collector.ts'
import { BlobLog } from '../src/blob-log.ts'
import { TelemetryStore, type TraceBatch } from '../src/telemetry-store.ts'

const binding = {sessionId:'research',topicId:'topic',presetId:'werden-supervisor'}
const start = (seq: number): HostEvent => ({type:'turn/start',seq,time:10,data:{turn:1}})
const end = (seq: number): HostEvent => ({type:'turn/end',seq,time:30,data:{turn:1,reason:{kind:'error',error:{code:'LIMIT',message:'private replay not needed'}}}})
function fixture() {
  const batches: TraceBatch[] = []
  const cursor = new Map<string, number>()
  const store = {
    getWatermark: (id:string) => cursor.get(id) ?? -1,
    persist(b:TraceBatch) { batches.push(b); if (b.lastHostSeq !== undefined) cursor.set(b.sessionId,b.lastHostSeq); return b.sessionId },
  }
  return {batches,store,cursor,getBinding:(id:string)=> id === binding.sessionId ? binding : undefined}
}

describe('insight collector', () => {
  it('captures one exact committed turn asynchronously and filters ordinary and analyst sessions', async () => {
    const f = fixture()
    const c = createCollector(f)
    const records = [start(0),end(1)]
    for (const id of ['other','research']) c.host({id,snapshotEvents:() => records},records[1]!)
    c.host({id:'research',header:{isSeeded:false,agentPreset:'werden-insight-analyst'},snapshotEvents:()=>records},records[1]!)
    expect(f.batches).toEqual([])
    await c.flush()
    expect(f.batches).toHaveLength(1)
    expect(f.batches[0]).toMatchObject({sessionId:'research',lastHostSeq:1,steps:[
      {kind:'turn_start',hostSeq:0}, {kind:'turn_end',hostSeq:1,errorCode:'LIMIT',payload:{outcome:'error'}},
    ]})
    await c.dispose()
    c.host({id:'research',snapshotEvents:()=>records},records[1]!)
    await c.flush()
    expect(f.batches).toHaveLength(1)
  })

  it('projects only recorded native metadata, matching successful audit tools and deduplicating frozen objects', async () => {
    const root = mkdtempSync(join(tmpdir(), 'insight-turns-'))
    const store = new TelemetryStore(root, { toolPayloadBytes: 128 })
    const events: HostEvent[] = []
    const records = { id: binding.sessionId, snapshotEvents: vi.fn((lo: number, hi: number) => events.slice(lo, hi)) }
    const collector = createCollector({ ...fixture(), store, capturesReasoning: () => true })
    const base = Date.parse('2026-01-01T00:00:00Z')
    let turn = 0
    function emit(type: string, data: Record<string, unknown> = {}) {
      const seq = events.length
      const event = { type, data: { turn, ...data }, seq, time: base + seq * 100 }
      events.push(event)
      collector.host(records, event)
    }
    const model = { kind: 'model', provider: 'host', model: 'lab/real-2', replayState: 'hidden-canary' }
    const usage = { inputTokens: 12, outputTokens: 0, cacheReadTokens: 16 }
    const id = '10000000-0000-0000-0000-000000000001', other = '20000000-0000-0000-0000-000000000002'
    const report = (objectId: string) => ({ kind: 'artifact', artifactType: 'survey-report', deliverableKind: 'survey',
      address: `werden:survey/${objectId}`, objectId, version: 1, checked: 4, verifiedCount: 4, title: 'private-canary' })
    const audit = { variant: 'audit', objectId: id, checked: 6, checkedClaims: 6, passedClaims: 6 }
    function result(name: string, meta: unknown, isError = false) {
      const callId = `call:${events.length}`
      emit('tool/call', { name, callId, arguments: '{}' })
      emit('tool/result', { message: { source: { kind: 'tool', callId }, content: [], isError }, meta })
    }
    const read = vi.spyOn(BlobLog.prototype, 'read')
    try {
      emit('turn/start')
      emit('assistant/message', { usage, message: { source: model, content: [
        { type: 'text', text: 'long-canary'.repeat(2000) }, { type: 'reasoning', text: 'reasoning-canary' },
      ] } })
      result('werden_evidence_audit', audit)
      result('werden_survey_report_write', report(id))
      result('werden_survey_report_write', report(id))
      result('werden_survey_report_write', report(other), true)
      result('werden_survey_card_upsert', report(other))
      emit('tool/result', { meta: report(other), message: { toolCallId: 'orphan' } })
      emit('assistant/message', { usage: { inputTokens: 3, outputTokens: 7 }, message: { source: model } })
      const elapsed = events.length * 100
      emit('turn/end', { reason: { kind: 'completed' } })
      await collector.flush()
      expect(store.contributionTurns(1)).toEqual({ truncated: false, rows: [{
        sessionId: 'research', turn: 0, startedAt: base, durationMs: elapsed, status: 'completed', model: 'host/lab/real-2',
        tokensIn: 15, tokensOut: 7, verifiedAnchors: 4, deliverables: 1, objectId: id, degradedReason: null,
      }] })
      turn++
      emit('turn/start')
      emit('assistant/message', { usage, message: { source: model } })
      emit('assistant/message', { usage: { inputTokens: 2 }, message: { source: { ...model, model: 'another' } } })
      result('werden_survey_report_write', { ...report(id), version: null })
      result('werden_survey_report_write', { ...report(other), degraded: true, degradedReason: 'arbitrary-canary' })
      result('werden_evidence_audit', { variant: 'audit', objectId: id, anchors: [1, 2], checked: 2 })
      emit('turn/end', { reason: { kind: 'error', error: { code: 'private-canary', message: 'error-canary' } } })
      turn++
      emit('turn/start')
      emit('assistant/message', { message: { source: { kind: 'model', model: 'sk-secret-canary' } } })
      result('werden_evidence_audit', audit)
      emit('turn/end', { reason: { kind: 'aborted', reason: { kind: 'user' } } })
      await collector.flush()
      const calls = records.snapshotEvents.mock.calls.length
      const summary = store.contributionTurns(2)
      expect(summary).toMatchObject({ truncated: true, rows: [
        { turn: 2, status: 'interrupted', tokensIn: null, tokensOut: null, model: null, verifiedAnchors: 6, deliverables: null, objectId: id },
        { turn: 1, status: 'failed', tokensIn: null, tokensOut: null, model: null, verifiedAnchors: null, deliverables: null, objectId: null, degradedReason: 'TOOL_DEGRADED' },
      ] })
      expect(JSON.stringify(store.contributionTurns(5000))).not.toContain('canary')
      expect(read).not.toHaveBeenCalled()
      expect(records.snapshotEvents).toHaveBeenCalledTimes(calls)
      const db = new DatabaseSync(join(root, 'telemetry.db'), { readOnly: true })
      try {
        const facts = db.prepare('SELECT * FROM trace_contribution_facts').all()
        expect(facts.length).toBeGreaterThan(0)
        expect(JSON.stringify(facts)).not.toContain('canary')
        expect(store.cleanup({ now: new Date('2026-01-10'), retentionDays: 1, maxDiskMb: 512 }).removed).toBe(1)
        expect(store.contributionTurns(50).rows).toEqual([])
        expect(db.prepare('SELECT * FROM trace_contribution_facts').all()).toEqual([])
      } finally { db.close() }
    } finally {
      read.mockRestore()
      await collector.dispose()
      store.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('pins the cold cut while paging backward, excludes fork prefix, and does not duplicate replay', async () => {
    const f = fixture()
    const records: HostEvent[] = [start(0),end(1),{type:'session/end-seed',seq:2,time:40,data:{inherited:true}},
      start(3),{type:'tool/call',seq:4,time:20,data:{turn:1,name:'search',callId:'call',arguments:'{"n":1}'}},
      {type:'tool/result',seq:5,time:29,data:{turn:1,message:{toolCallId:'call',content:[{type:'text',text:'{"degraded":true,"reason":"OFFLINE"}'}]}}},end(6)]
    const history = vi.fn(async (request: {throughSeq?:number;beforeSeq?:number}) => {
      const cursor = request.throughSeq ?? 6
      const end = request.beforeSeq ?? cursor + 1
      const start = Math.max(0,end-2)
      return {cursor,hasMore:start > 0,records:records.slice(start,end).map(event=>({event}))}
    })
    const c = createCollector({...f,history,listBindings:()=>[binding]})
    c.recover(); await c.flush()
    expect(history.mock.calls.map(([r])=>[r.throughSeq,r.beforeSeq])).toEqual([[undefined,undefined],[6,5],[6,3],[6,1]])
    expect(f.batches).toHaveLength(1)
    expect(f.batches[0]).toMatchObject({lastHostSeq:6,steps:[{hostSeq:3}, {hostSeq:4}, {hostSeq:5,toolName:'search',durationMs:9,degraded:true}, {hostSeq:6}],
      signals:[{kind:'TOOL_DEGRADED',hostSeq:5}]})
    c.recover(); await c.flush()
    expect(f.batches).toHaveLength(1)
    await c.dispose()
  })

  it('does not make a paged gap or non-durable interrupted tail into a successful watermark', async () => {
    const f = fixture()
    const onIssue = vi.fn()
    const history = vi.fn(async () => ({cursor:3,hasMore:false,records:[{event:start(0)},{event:end(1)},{event:{...end(3),data:{turn:2,reason:{kind:'interrupted'}}}}]}))
    const c = createCollector({...f,history,listBindings:()=>[binding],onIssue})
    c.recover(); await c.flush()
    expect(f.batches).toEqual([])
    expect(onIssue).toHaveBeenCalledWith({code:'CAPTURE_HISTORY_GAP',sessionId:'research'})
    history.mockResolvedValueOnce({cursor:3,hasMore:false,records:[{event:start(0)},{event:end(1)},{event:start(2)},{event:{...end(3),data:{turn:2,reason:{kind:'interrupted'}}}}]})
    c.recover(); await c.flush()
    expect(f.cursor.get('research')).toBe(1)
    expect(onIssue).toHaveBeenCalledWith({code:'CAPTURE_INCOMPLETE_TAIL',sessionId:'research'})
    await c.dispose()
  })

  it('accepts only opted-in host-exposed reasoning, real usage, and correlated durable approval outcomes', async () => {
    const f = fixture()
    let reasoning = false
    const c = createCollector({...f,capturesReasoning:()=>reasoning})
    const records: HostEvent[] = [start(0),{type:'assistant/message',seq:1,time:15,data:{turn:1,message:{source:{kind:'model',replayState:'provider replay'},content:[
      {type:'text',text:'Visible response'}, {type:'reasoning',text:'Visible reasoning'}, {type:'reasoning',text:'Hidden reasoning',private:true},
      {type:'reasoning',text:'Encrypted replay',encrypted_content:'secret'}]},stream:[{reasoning:'Raw stream'}],usage:{inputTokens:12,outputTokens:3,cacheReadTokens:0}}},
      {type:'approval/asked',seq:2,time:16,data:{id:'a',toolName:'mutator',reason:'private approval prose'}},
      {type:'approval/decided',seq:3,time:17,data:{id:'b',outcome:'rejected'}},
      {type:'approval/decided',seq:4,time:18,data:{id:'a',outcome:'rejected'}},end(5)]
    const live = {id:'research',snapshotEvents:(lo=0,hi=records.length)=>records.slice(lo,hi)}
    c.host(live,records[5]!); await c.flush()
    expect(f.batches[0]).toMatchObject({steps:[{kind:'turn_start'}, {kind:'assistant_text',usage:{tokensIn:12,tokensOut:3,cacheReadTokens:0}},
      {kind:'guard_block',hostSeq:4,toolName:'mutator',errorCode:'TOOL_APPROVAL_DENIED'}, {kind:'turn_end'}]})
    expect(JSON.stringify(f.batches)).not.toMatch(/Visible reasoning|Hidden reasoning|Encrypted replay|provider replay|Raw stream|private approval prose/)
    reasoning = true
    records.push(...records.slice().map(e=>({...e,seq:e.seq+6})))
    c.host(live,records[11]!); await c.flush()
    expect(f.batches[1]?.steps).toContainEqual(expect.objectContaining({kind:'reasoning',publicReasoning:'Visible reasoning'}))
    expect(JSON.stringify(f.batches)).not.toMatch(/Hidden reasoning|Encrypted replay|provider replay|Raw stream|private approval prose/)
    await c.dispose()
  })

  it('invalidates in-flight history and never replays paused, fenced, inherited or unobserved turns', async () => {
    const f = fixture()
    let policy = {enabled:true,liveOnly:false}
    let opened!: () => void
    const reading = new Promise<void>(resolve => { opened = resolve })
    let unblock!: () => void
    const completion = new Promise<void>(resolve => { unblock = resolve })
    const history = vi.fn(async () => {
      opened(); await completion // Simulate a source that returns despite being aborted.
      return {cursor:1,hasMore:false,records:[{event:start(0)},{event:end(1)}]}
    })
    const c = createCollector({...f,capturePolicy:()=>policy,listBindings:()=>[binding],history})
    const records = [start(0),end(1),start(2),end(3),start(4),end(5),start(6),end(7)]
    const snapshotEvents = vi.fn((lo=0,hi=records.length)=>records.slice(lo,hi))
    const live = {id:'research',inheritedEventCount:2,firstLiveSeq:4,snapshotEvents}
    c.recover(); await reading
    const queued = c.interaction({sessionId:'research',kind:'feedback-up',at:10})
    policy = {enabled:false,liveOnly:true}; c.invalidateCapture()
    c.host(live,records[4]!) // This turn spans the paused interval.
    await expect(queued).resolves.toBe(false)
    await expect(c.interaction({sessionId:'research',kind:'feedback-up',at:10})).resolves.toBe(false)
    policy = {enabled:true,liveOnly:true}; c.invalidateCapture(); c.recover()
    c.host(live,records[5]!)
    c.host(live,records[0]!); c.host(live,records[1]!) // Inherited.
    c.host(live,records[2]!); c.host(live,records[3]!) // Restored, not live.
    c.host(live,records[6]!); c.host({...live},records[7]!) // A new session object cannot close the original's admitted turn.
    c.host(live,records[6]!); c.host(live,records[7]!)
    unblock(); await c.flush()
    expect(history).toHaveBeenCalledTimes(1)
    expect(snapshotEvents.mock.calls).toEqual([[6,8]])
    expect(f.batches).toHaveLength(1)
    expect(f.batches[0]).toMatchObject({lastHostSeq:7,steps:[{hostSeq:6},{hostSeq:7}]})
    await c.dispose()
  })

  it('bounds queued work, acknowledges durable feedback and aborts a single cold drain on release', async () => {
    const f = fixture()
    const onIssue = vi.fn()
    let admit!: () => void
    const opened = new Promise<void>(resolve => { admit = resolve })
    const history = vi.fn((_request:unknown,signal:AbortSignal) => new Promise<never>((_res,reject) => {
      admit()
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
    }))
    const c = createCollector({...f,history,onIssue,maxQueue:1})
    c.host({id:'research'},end(1))
    await opened
    const queued = c.interaction({sessionId:'research',kind:'feedback-up',at:10,key:'vote',turn:1,tag:'reusable'})
    await expect(c.interaction({sessionId:'research',kind:'feedback-up',at:11})).resolves.toBe(false)
    expect(onIssue).toHaveBeenCalledWith({code:'CAPTURE_QUEUE_OVERFLOW'})
    expect(history).toHaveBeenCalledTimes(1)
    await c.dispose()
    await expect(queued).resolves.toBe(false)
    expect(f.batches).toEqual([])
    const next = createCollector(f)
    await expect(next.interaction({sessionId:'research',kind:'feedback-up',at:10,key:'vote',turn:1,tag:'reusable'})).resolves.toBe(true)
    expect(f.batches[0]).toMatchObject({steps:[{key:'interaction:vote',turn:1,payload:{event:'feedback-up',tag:'reusable'}}],
      signals:[{kind:'WORKFLOW_SUCCEEDED',key:'interaction:vote:WORKFLOW_SUCCEEDED'}]})
    await next.dispose()
  })

  it('requires external creation and completion in the same live capture window after the fence', async () => {
    const f = fixture()
    const fields = {agentId:'external',agentRevision:2,runtime:'codex' as const,sessionId:'research',parentRunId:null,
      tokensIn:null,tokensOut:null,startedAt:'2026-12-09T00:00:00Z',endedAt:'2026-12-09T00:01:00Z'}
    const rows = new Map(['old','crosses','new'].map(runId=>[runId,{...fields,runId,status:'completed'}]))
    const readRunLog = vi.fn(()=>[])
    const listRuns = vi.fn(()=>rows.values())
    const c = createCollector({...f,capturePolicy:()=>({enabled:true,liveOnly:true}),getRun:id=>rows.get(id),listRuns,readRunLog})
    let seq = 0
    const publish = (runId:string,status:string)=> c.workspace({seq:seq++,type:'agent-activity',payload:{...rows.get(runId),status}})
    publish('old','running'); publish('old','completed')
    publish('crosses','pending'); c.invalidateCapture(); publish('crosses','completed')
    publish('new','pending'); publish('new','completed')
    c.recover(); await c.flush(); await c.dispose()
    expect(listRuns).not.toHaveBeenCalled()
    expect(readRunLog).toHaveBeenCalledExactlyOnceWith('new')
    expect(f.batches).toMatchObject([{sessionId:'ext:new'}])
  })

  it('links native children and imports only attributed terminal external retained logs', async () => {
    const f = fixture()
    const child = {...binding,sessionId:'child',parentSessionId:'research',presetId:'werden-literature'}
    const row = {runId:'run',agentId:'external',agentRevision:2,runtime:'codex' as const,sessionId:'child',parentRunId:null,status:'completed',
      tokensIn:17,tokensOut:null,startedAt:'2026-12-09T00:00:00Z',endedAt:'2026-12-09T00:01:00Z'}
    const readRunLog = vi.fn(()=>[
      {kind:'item.completed',stream:'stdout',text:'{"type":"item.completed","item":{"type":"agent_message","text":"Public external result"}}'},
      {kind:'item.completed',stream:'stdout',text:'{"type":"item.completed","item":{"type":"reasoning","text":"CLI reasoning leak"}}'},
    ])
    const c = createCollector({...f,getBinding:id=>id === 'child' ? child : f.getBinding(id),listBindings:()=>[],getRun:()=>row,listRuns:()=>[row],readRunLog})
    c.workspace({seq:1,type:'object-ready',payload:{objectId:'o',state:'active'}})
    c.workspace({seq:2,type:'agent-activity',payload:{sessionId:'ordinary',runtime:'codex',runId:'run',status:'completed'}})
    c.workspace({seq:3,type:'specialist-unreported',payload:{sessionId:'child'}})
    c.recover(); await c.flush()
    // Having an external watermark prevents explicit/retention deletion from being reversed by replays.
    c.workspace({seq:4,type:'agent-activity',payload:{sessionId:'child',runtime:'codex',runId:'run',status:'completed'}})
    c.recover(); await c.flush(); await c.dispose()
    expect(readRunLog).toHaveBeenCalledExactlyOnceWith('run')
    expect(f.batches).toHaveLength(2)
    expect(f.batches[0]).toMatchObject({sessionId:'child',rootSessionId:'research',parentSessionId:'research',depth:1,signals:[{kind:'SUBAGENT_UNREPORTED'}]})
    expect(f.batches[1]).toMatchObject({sessionId:'ext:run',rootSessionId:'research',parentSessionId:'child',depth:2,runtime:'codex',lastHostSeq:0,steps:[
      {kind:'external_log',key:'run-log:0',payload:{text:'Public external result'}},
      {kind:'external_log',key:'run-log:1',payload:{kind:'item.completed',stream:'stdout'}},
      {kind:'external_run',key:'run-terminal',usage:{tokensIn:17},payload:{logStatus:'retained-segments'}},
    ]})
    expect(JSON.stringify(f.batches)).not.toContain('CLI reasoning leak')
  })
})
