import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { objectTools } from '../src/object-tools.ts'
import { checkDocumentChange } from '../src/object-tools-policy.ts'

const idea = { schemaVersion:1, context:{goal:'Study',stage:'diverging'}, candidates:[], selected:[], iterations:[], scorecards:[] }
const refereeOnly = {code:'OBJECT_DOMAIN_TOOL_REQUIRED'}, forbidden = {code:'OBJECT_SCOPE_DENIED'}
describe('managed object tools',()=>{
  let ctx:Context, root:string, ws:workspace.WerdenWorkspaceService
  beforeEach(async()=>{root=mkdtempSync(join(tmpdir(),'werden-object-tools-'));ctx=new Context();await ctx.plugin(workspace,{dataRoot:root}).await();ws=ctx.werdenWorkspace
    for(const id of ['a','b'])ws.upsertTopic({id,slug:id,title:id,updatedAt:0,phase:'ideating'})
  })
  afterEach(async()=>{await ctx.fiber.dispose();expect(ctx.get('werdenObjects')).toBeUndefined();rmSync(root,{recursive:true,force:true})})
  function session(presetId='werden-supervisor', topicId='a') {
    const b=ws.bindSession({sessionId:`${topicId}-${presetId}`,presetId,topicId,title:'Test'})
    const tools=objectTools({ws},b), controller=new AbortController()
    const events=[{type:'turn/start',seq:8,data:{turn:2}},{type:'tool/call',seq:9,data:{turn:2,callId:'root'}},{type:'turn/start',seq:12,data:{turn:3}}]
    const exec={rootCallId:'root',signal:controller.signal,agent:{id:b.sessionId,session:{snapshotEvents:()=>events}}} as unknown as ToolRunContext
    return {tools,b,exec,controller,call:(name:string,args:Record<string,unknown>)=>tools.find(t=>t.name===`werden_object_${name}`)!.execute(args,exec)}
  }
  it('creates objects immediately without approval, auto-mounts to questions, and edits/links/restores with immutable turn provenance',async()=>{
    const {call,tools,b}=session();expect(tools).toHaveLength(8)
    const dst=await ws.createObject('dataset','a',{title:'data'})
    const q0 = ws.questionCanvas.upsertQuestion({ topicId: 'a', code: 'Q0', title: '北极星问题', focusTier: 'horizon', what: 'goal', why: '', how: '', progress: '' })
    // creation takes effect immediately without approval popup and auto-mounts onto Q0
    const created=await call('create',{kind:'idea',title:'concept'}) as {objectId:string;status:string;questionId?:string;questionCode?:string}
    expect(created.status).toBe('created')
    expect(created.questionId).toBe(q0.id)
    expect(created.questionCode).toBe('Q0')
    expect(ws.topicObjectSnapshot('a').objects.map(o=>o.objectId)).toEqual(expect.arrayContaining([dst.id, created.objectId]))
    expect(tools.find(t=>t.name==='werden_object_create')!.output.presentationMeta!({},created)).toMatchObject({kind:'artifact',deliverable:true,objectId:created.objectId})
    const objectId=created.objectId
    expect(await call('list',{kind:'idea'})).toMatchObject({objects:[{id:objectId,title:'concept',role:'primary',edgeCounts:{outgoing:0}}]})
    await call('write_file',{objectId,relPath:'idea.json',content:JSON.stringify(idea),expectedDraftRevision:0})
    // arbitrary custom JSON in draft/ of structured objects is blocked
    await expect(call('write_file',{objectId,relPath:'peco-candidates-SIMULATED.json',content:'{"raw":true}',expectedDraftRevision:1})).rejects.toMatchObject(refereeOnly)
    expect(await call('inspect',{objectId,includeStructuredDoc:true})).toMatchObject({structuredDoc:idea,draftFiles:['idea.json']})
    const edited={...idea,context:{...idea.context,goal:'new goal'}}
    await call('write_file',{objectId,relPath:'idea.json',content:JSON.stringify(edited),expectedDraftRevision:1})
    await call('write_file',{objectId,relPath:'idea.md',content:'v1 text',expectedDraftRevision:2})
    const bytes=Buffer.from([255,0,2]);await call('write_file',{objectId,relPath:'results/main.bin',content:bytes.toString('base64'),encoding:'base64',expectedDraftRevision:3})
    await expect(call('write_file',{objectId,relPath:'results/main.bin',content:'oops',expectedDraftRevision:3})).rejects.toMatchObject({code:'VERSION_CONFLICT'})
    await call('link',{action:'link',srcObjectId:objectId,dstObjectId:dst.id,relation:'tests'})
    expect(await call('freeze',{objectId,expectedDraftRevision:4,summary:'milestone'})).toMatchObject({currentVersion:1,downstreamObjectIds:[dst.id]})
    expect(await ws.objects.inspect(objectId)).toMatchObject({versionProvenance:{1:{sessionId:b.sessionId,topicId:'a',agentId:b.presetId,turnSeq:8}}})
    expect(await call('read_file',{objectId,relPath:'results/main.bin',version:1})).toMatchObject({content:bytes.toString('base64'),encoding:'base64'})
    await call('write_file',{objectId,relPath:'idea.md',content:'v2 text',expectedDraftRevision:5})
    await call('rollback',{objectId,targetVersion:1,expectedDraftRevision:6});expect(await call('read_file',{objectId,relPath:'idea.md'})).toMatchObject({content:'v1 text'})
    await call('link',{action:'unlink',srcObjectId:objectId,dstObjectId:dst.id,relation:'tests'});expect(ws.topicObjectSnapshot('a').objectEdges).toHaveLength(0)
  })
  it('only grants cross-topic access through authorized placements, not user-supplied ids or topic overrides',async()=>{
    const supervisor=session(),specialist=session('werden-ideation'), other=session('werden-ideation','b')
    const a=await ws.createObject('idea','a'), foreign=await ws.createObject('idea','b');const source={objectId:foreign.id}
    for(const [name,args] of [['inspect',source],['read_file',{...source,relPath:'idea.md'}],['write_file',{...source,relPath:'x',content:'x',expectedDraftRevision:0}],['link',{action:'link',srcObjectId:a.id,dstObjectId:foreign.id,relation:'cites'}],['link',{action:'mount_shared',srcObjectId:a.id,topicId:'b'}],['list',{allTopics:true}]] as const){await expect(specialist.call(name,args)).rejects.toMatchObject(forbidden)}
    await expect(supervisor.call('inspect',source)).rejects.toMatchObject(forbidden)
    await expect(supervisor.call('link',{action:'mount_shared',srcObjectId:foreign.id,topicId:'a'})).rejects.toMatchObject(forbidden)
    await supervisor.call('link',{action:'mount_shared',srcObjectId:a.id,topicId:'b'});expect(await other.call('inspect',{objectId:a.id})).toMatchObject({id:a.id,sharedTopicIds:['b']})
    expect((await supervisor.call('list',{allTopics:true}) as {objects:unknown[]}).objects).toHaveLength(2)
    const tool=supervisor.tools.find(t=>t.name==='werden_object_list')!;await expect(tool.execute({},other.exec)).rejects.toMatchObject(forbidden)
    specialist.controller.abort();await expect(specialist.call('list',{})).rejects.toMatchObject({name:'AbortError'})
  })
  it('rejects authorship/approval bypasses on overwrite, case aliases, and rollback',async()=>{
    const {call}=session()
    const {objectId}=await call('create',{kind:'idea',title:'idea'}) as {objectId:string}
    expect(ws.topicObjectSnapshot('a').objects).toHaveLength(1)
    for(const doc of [{...idea,selected:[{candidateId:'C'}]},{...idea,scorecards:[{}]},{...idea,context:{goal:'X',stage:'committed'}}]){
      await expect(call('write_file',{objectId,relPath:'idea.json',content:JSON.stringify(doc),expectedDraftRevision:0})).rejects.toMatchObject(refereeOnly)
    }
    await expect(call('write_file',{objectId,relPath:'IDEA.JSON',content:'{}',expectedDraftRevision:0})).rejects.toMatchObject(refereeOnly)
    const survey=await call('create',{kind:'survey',title:'survey'}) as {objectId:string}
    await expect(call('write_file',{objectId:survey.objectId!,relPath:'report.md',content:'unaudited report',expectedDraftRevision:0})).rejects.toMatchObject(refereeOnly)
    await call('write_file',{objectId,relPath:'idea.json',content:JSON.stringify(idea),expectedDraftRevision:0})
    await call('freeze',{objectId,expectedDraftRevision:1});const args={objectId,expectedDraftRevision:2,relPath:'idea.json'}
    await expect(call('write_file',{...args,encoding:'base64',content:Buffer.from(JSON.stringify({...idea,iterations:[{}]})).toString('base64')})).rejects.toMatchObject(refereeOnly)
    await expect(call('write_file',{...args,relPath:'IDEA.JSON',content:'{}'})).rejects.toMatchObject(refereeOnly)
    await expect(call('write_file',{...args,relPath:'../idea.json',content:'{}'})).rejects.toMatchObject({code:'INVALID_NAME'})
    await ws.objects.writeStructuredDoc(objectId,'idea',{...idea,context:{goal:'Reviewed',stage:'scoring'}},2)
    await expect(call('rollback',{objectId,targetVersion:1,expectedDraftRevision:3})).rejects.toMatchObject(refereeOnly)
    const readOnly=objectTools({ws},{topicId:'a',sessionId:'reviewer',title:'auditor',presetId:'werden-audit-referee'})
    expect(readOnly.map(t=>t.name)).toEqual(['werden_object_list','werden_object_inspect','werden_object_read_file'])
  })
  it('rejects untyped JSON side channels while preserving ordinary text and binary assets', async () => {
    const { call } = session()
    const object = await ws.createObject('idea', 'a')
    await expect(call('write_file', {
      objectId: object.id,
      relPath: 'notes.json',
      content: JSON.stringify({ candidates: [{ id: 'unvalidated' }] }),
      expectedDraftRevision: 0,
    })).rejects.toMatchObject({ code: 'OBJECT_DOMAIN_TOOL_REQUIRED' })
    await expect(call('write_file', {
      objectId: object.id,
      relPath: 'nested/notes.json',
      content: '{}',
      expectedDraftRevision: 0,
    })).rejects.toMatchObject({ code: 'OBJECT_DOMAIN_TOOL_REQUIRED' })
    await call('write_file', { objectId: object.id, relPath: 'notes.md', content: '# Working note', expectedDraftRevision: 0 })
    await call('write_file', {
      objectId: object.id,
      relPath: 'input.json',
      target: 'assets',
      content: Buffer.from('{"source":"fixture"}').toString('base64'),
      encoding: 'base64',
      expectedDraftRevision: 1,
    })
    expect((await ws.objects.readAssetBytes(object.id, 'input.json')).toString('utf8')).toBe('{"source":"fixture"}')
  })

  it('rejects shared writes, report layouts, direct manuscript replacements and audited publication through generic tools', async () => {
    const a = session(), b = session('werden-supervisor', 'b')
    const { id } = await ws.createObject('manuscript', 'a')
    ws.shareObject('b', id)
    const contents = { objectId: id, relPath: 'main.md', content: 'first', expectedDraftRevision: 0 }
    await expect(b.call('write_file', contents)).rejects.toMatchObject(forbidden)
    await a.call('write_file', contents)
    await expect(a.call('write_file', { ...contents, content: 'changed', expectedDraftRevision: 1 })).rejects.toMatchObject(refereeOnly)
    await expect(b.call('freeze', { objectId: id, expectedDraftRevision: 1 })).rejects.toMatchObject(forbidden)
    const experiment = await ws.createObject('experiment', 'a')
    for (const target of ['draft', 'assets']) {
      await expect(a.call('write_file', { ...contents, target, objectId: experiment.id, relPath: 'REPORT-LAYOUT.JSON' })).rejects.toMatchObject(refereeOnly)
    }
    const survey = await ws.createObject('survey', 'a')
    for (const action of ['freeze', 'rollback']) {
      await expect(a.call(action, { objectId: survey.id, expectedDraftRevision: 0, ...(action === 'rollback' ? { targetVersion: 1 } : {}) }))
        .rejects.toMatchObject({ code: 'SURVEY_AUDIT_REQUIRED' })
    }
  })
  it('protects both directions of a missing-document transition after extracting the shared policy', () => {
    for (const [kind, reviewed] of [
      ['survey', { citationAudit: { unverifiedCiteCount: 0 } }],
      ['dataset', { splitManifest: { seed: 3 } }],
      ['figure', { qualityAudit: { preflight: { status: 'pass' } } }],
      ['idea', { context: { stage: 'scoring' } }],
    ] as const) {
      expect(() => checkDocumentChange(kind, reviewed, undefined)).toThrow(expect.objectContaining(refereeOnly))
      expect(() => checkDocumentChange(kind, undefined, reviewed)).toThrow(expect.objectContaining(refereeOnly))
    }
    expect(() => checkDocumentChange('idea', undefined, idea)).not.toThrow()
  })
  it('protects the whole locked protocol and submitted reports, including deletion',()=>{
    const doc={protocol:{lock:{locked:true},objective:'original'},evidenceChain:{evalIntegrityAudit:{overallStatus:'pass'}}}
    for(const after of [undefined,{...doc,protocol:{lock:{locked:false}}},{...doc,protocol:{...doc.protocol,objective:'rewritten'}},{...doc,evidenceChain:{}}]){
      expect(()=>checkDocumentChange('experiment',doc,after)).toThrow(expect.objectContaining(refereeOnly))
    }
    expect(()=>checkDocumentChange('manuscript',undefined,{preSubmissionAudit:{}})).toThrow(expect.objectContaining(refereeOnly))
    expect(()=>checkDocumentChange('manuscript',undefined,{meaningRiskDiffs:[{decision:'accepted'}]})).toThrow(expect.objectContaining(refereeOnly))
  })
  it('keeps list and inspect stale results aligned and hides cross-topic dependency paths',async()=>{
    const {call}=session()
    const src=await ws.createObject('experiment','a',{title:'source'}), mid=await ws.createObject('figure','a',{title:'middle'}), dst=await ws.createObject('manuscript','a',{title:'local dependent'})
    const foreign=await ws.createObject('experiment','b',{title:'foreign'}), foreignOnly=await ws.createObject('manuscript','a',{title:'cross-topic dependent'})
    ws.upsertObjectEdge({id:'local-source-middle',fromObjectId:src.id,toObjectId:mid.id,relation:'evidences',createdInTopicId:'a'})
    ws.upsertObjectEdge({id:'local-middle-dest',fromObjectId:mid.id,toObjectId:dst.id,relation:'evidences',createdInTopicId:'a'})
    ws.upsertObjectEdge({id:'foreign-dest',fromObjectId:foreign.id,toObjectId:foreignOnly.id,relation:'cites',createdInTopicId:'b'})
    await ws.objects.writeDraft(src.id,'results/source.csv','changed',0)
    await ws.objects.writeDraft(foreign.id,'results/foreign.csv','changed',0)
    const rows=(await call('list',{}) as {objects:{id:string;upstreamStale:boolean}[]}).objects
    expect(rows.find(row=>row.id===dst.id)?.upstreamStale).toBe(true)
    expect(rows.find(row=>row.id===foreignOnly.id)?.upstreamStale).toBe(false)
    const detail=await call('inspect',{objectId:dst.id}) as {upstreamStaleReasons:{upstreamObjectId:string;edgeId:string;depth:number}[]}
    expect(detail.upstreamStaleReasons).toContainEqual(expect.objectContaining({upstreamObjectId:src.id,edgeId:'local-middle-dest',depth:2}))
    expect(detail.upstreamStaleReasons.some(reason=>reason.upstreamObjectId===foreign.id)).toBe(false)
    expect(await call('inspect',{objectId:foreignOnly.id})).toMatchObject({upstreamStaleReasons:[]})
  })
  it('validates targetQuestionId early in werden_object_create and lists valid topic question IDs on mismatch (BUG-W5-02)', async () => {
    const { call } = session()
    // Empty question graph: passing an Idea candidate ID like "C4" fails immediately without polluting the canvas
    await expect(call('create', { kind: 'manuscript', title: '专利交底书', targetQuestionId: 'C4', relation: 'validates' }))
      .rejects.toMatchObject({ code: 'INVALID_ARGS', message: expect.stringContaining('C4') })
    expect(ws.questionCanvas.listPendingProposals('a')).toHaveLength(0)

    // Populate topic 'a' with Q0 & Q1 and topic 'b' with Q9 (cross-topic must not leak)
    ws.questionCanvas.upsertQuestion({ id: 'q-a0', topicId: 'a', code: 'Q0', title: '总问题', what: 'w0', why: '', how: '', progress: '' })
    ws.questionCanvas.upsertQuestion({ id: 'q-a1', topicId: 'a', code: 'Q1', title: '子问题', what: 'w1', why: '', how: '', progress: '' })
    ws.questionCanvas.upsertQuestion({ id: 'q-b9', topicId: 'b', code: 'Q9', title: '他课题问题', what: 'w9', why: '', how: '', progress: '' })

    // Invalid candidate ID "C4" is rejected with actionable valid question IDs (Q0, Q1) and leaves zero proposals
    const invalidErr = await call('create', { kind: 'manuscript', title: '专利交底书', targetQuestionId: 'C4', relation: 'validates' }).catch(e => e)
    expect(invalidErr).toMatchObject({ code: 'INVALID_ARGS' })
    expect(String(invalidErr.message)).toContain('C4')
    expect(String(invalidErr.message)).toContain('Q0')
    expect(String(invalidErr.message)).toContain('Q1')
    expect(String(invalidErr.message)).not.toContain('Q9')
    expect(ws.questionCanvas.listPendingProposals('a')).toHaveLength(0)

    // Cross-topic question ID "Q9" is also rejected
    await expect(call('create', { kind: 'manuscript', title: '跨课题挂载', targetQuestionId: 'Q9' }))
      .rejects.toMatchObject({ code: 'INVALID_ARGS' })
    expect(ws.questionCanvas.listPendingProposals('a')).toHaveLength(0)

    // Valid question code "Q1" creates object immediately without approval and attaches cleanly onto q-a1
    const byCode = await call('create', { kind: 'manuscript', title: '按编号挂载', targetQuestionId: 'Q1', relation: 'validates' }) as { objectId: string; status: string; targetQuestionId?: string; questionId?: string }
    expect(byCode).toMatchObject({ status: 'created', targetQuestionId: 'Q1', questionId: 'q-a1' })
    expect(byCode.objectId).toBeTruthy()
    expect((await ws.questionCanvasSnapshot('a')).objectLinks).toContainEqual(
      expect.objectContaining({ objectId: byCode.objectId, questionId: 'q-a1', relation: 'validates' }),
    )

    // Valid question UUID "q-a0" succeeds immediately
    const byId = await call('create', { kind: 'idea', title: '按ID挂载', targetQuestionId: 'q-a0' }) as { objectId: string; status: string; questionId?: string }
    expect(byId).toMatchObject({ status: 'created', questionId: 'q-a0' })
    expect(byId.objectId).toBeTruthy()

    // Same-turn pending create_question proposal is also accepted as targetQuestionId and auto-wired on acceptAll
    const pendingQ = ws.questionCanvas.createProposal({
      topicId: 'a', level: 'L4', kind: 'create_question', summary: 'Q2', rationale: 'r',
      payload: { code: 'Q2', title: '新子问题', focusTier: 'active' },
    })
    const byPending = await call('create', { kind: 'experiment', title: '同轮新问题挂载', targetQuestionId: pendingQ.id }) as { objectId: string; status: string }
    expect(byPending.status).toBe('created')
    const allAccepted = await ws.acceptAllCanvasProposals('a')
    expect(allAccepted.skipped).toHaveLength(0)
    expect(allAccepted.accepted).toHaveLength(2)
  })
})
