import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it } from 'vitest'
import { INTAKE_PRESET, type SourceRecord } from '@werden-science/dsh-contracts'
import * as plugin from '../src/index.ts'

const roots:string[]=[]
const contexts:Context[]=[]
async function setup(root=mkdtempSync(join(tmpdir(),'werden-intake-'))) {
  if (!roots.includes(root)) roots.push(root)
  const ctx=new Context(); contexts.push(ctx)
  const fiber=ctx.plugin(plugin,{dataRoot:root})
  await fiber.await()
  const ws=ctx.werdenWorkspace
  return {ctx,ws,root,fiber,store:ws.intake}
}
afterEach(async()=>{
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) rmSync(root,{recursive:true,force:true})
})
const history:SourceRecord={ref:{id:'s',kind:'session',title:'测试对话',revision:'r',source:'pi',readable:true},locator:'private/session'}
const folder:SourceRecord={ref:{id:'a',kind:'folder',title:'笔记',revision:'v',source:'folder',readable:true},locator:'private/notes'}
const other:SourceRecord={ref:{...folder.ref,id:'b'},locator:'private/other'}
const model={provider:'test',model:'isolated'}
const values={title:'课题A',coreQuestion:'研究的核心问题是什么？',goal:'区分差异',subject:''}
const request=(rev:number)=>({expectedRevision:rev,requestId:randomUUID(),values,confirmQuestion:true,startChat:true})
const fragment={id:'fragment',sourceId:'s',label:'第 2 回合',turnId:'t2',text:'DO_NOT_BROADCAST',revision:'r'}

it('persists just references, a confirmed root and one user conversation, without publishing the internal session',async()=>{
  const {ws,root,store,fiber,ctx}=await setup()
  const empty=store.create({title:'课题A'})
  const patch={expectedRevision:empty.revision,values:empty.values,records:[history,folder,other,folder],excluded:[]}
  expect(()=>store.patch(empty.id,patch)).toThrowError(expect.objectContaining({code:'SOURCE_PERMISSION_REQUIRED'}))
  store.setConsent(true)
  const draft=store.patch(empty.id,patch)
  expect(draft.sources.map(s=>s.id)).toEqual(['s','a','b'])
  const start={expectedRevision:draft.revision,requestId:'start',model}
  const run=store.organize(draft.id,start).run!
  expect(store.organize(draft.id,start).run?.sessionId).toBe(run.sessionId)
  expect(store.pending()).toHaveLength(1)
  expect(store.binding(run.sessionId)?.presetId).toBe('werden-topic-intake')
  expect(ws.getBinding(run.sessionId,true)).toBeUndefined()
  expect(ws.listBindings(true)).toEqual([])
  expect(ws.snapshot(undefined,true).topics).toEqual([])
  expect(ws.canvasObjectGraph().topics).toEqual([])
  expect(()=>ws.bindSession({sessionId:'manual',topicId:run.topicId,presetId:INTAKE_PRESET,title:'X'})).toThrow()
  store.activate(run.sessionId)
  store.progress(run.id,'organizing',3)
  expect(()=>store.submit(run.id,{values,refs:{coreQuestion:['forged'],goal:['fragment']}},[fragment])).toThrow()
  store.submit(run.id,{values,refs:{coreQuestion:['fragment'],goal:['fragment']}},[fragment])
  expect(store.pending()).toEqual([])
  expect(store.binding(run.sessionId)).toBeUndefined()
  expect(()=>store.submit(run.id,{values,refs:{}},[fragment])).toThrow()
  expect(ws.questionCanvas.snapshot(run.topicId).questions).toEqual([])
  const review=store.draft(draft.id)
  expect(review.run).toMatchObject({count:1,skipped:2,degraded:true,reason:'INTAKE_PARTIAL'})
  expect(review.suggestions?.goal).toBe('区分差异')
  const commit={...request(review.revision),values:{...values,goal:'用户修改'}}
  const receipt=store.commit(draft.id,commit)
  expect(receipt.topicId).toBe(run.topicId)
  expect(store.commit(draft.id,commit)).toEqual(receipt)
  expect(()=>store.commit(draft.id,{...commit,startChat:false})).toThrowError(expect.objectContaining({code:'IDEMPOTENCY_CONFLICT'}))
  expect(ws.listBindings()).toMatchObject([{sessionId:receipt.sessionId,presetId:'werden-supervisor',state:'pending'}])
  expect(store.root(receipt.topicId)).toMatchObject({id:receipt.rootId,values:commit.values,refs:{coreQuestion:[{turnId:'t2'}]}})
  expect(store.root(receipt.topicId)?.refs.goal).toBeUndefined()
  expect(JSON.stringify(ws.eventsSince(0,500))).not.toMatch(/private\/|DO_NOT_BROADCAST/)
  expect(JSON.stringify(store.root(receipt.topicId))).not.toContain('DO_NOT_BROADCAST')
  ws.activateBinding(receipt.sessionId!)
  await fiber.dispose()
  expect(ctx.get('werdenWorkspace')).toBeUndefined()
  const again=await setup(root)
  expect(again.store.commit(draft.id,commit).sessionReady).toBe(true)
  expect(again.ws.listBindings(true)).toHaveLength(1)
  expect(again.store.authorizePreview('topic',run.topicId,'s')).toEqual(history)
  expect(again.store.overview().topics[0]).toMatchObject({sessionCount:1,objectCount:0,question:values.coreQuestion,folderNames:['笔记','笔记']})
  expect((await again.ws.questionCanvasSnapshot(run.topicId)).questions).toMatchObject([{id:receipt.rootId,code:'Q0',versions:[{researchGoal:'用户修改',researchSubject:'',why:'',how:''}]}])
},30000)

it('abandons stale suggestions after revocation without granting access or losing manual input',async()=>{
  const {root,fiber,store}=await setup()
  store.setConsent(true)
  const initial=store.create({title:values.title})
  const patch={expectedRevision:initial.revision,values:initial.values,records:[history],excluded:[]}
  expect(()=>store.patch(initial.id,{...patch,records:[{...history,ref:{...history.ref,ticket:'ephemeral'}}]}))
    .toThrowError(expect.objectContaining({code:'SOURCE_INVALID'}))
  const chosen=store.patch(initial.id,patch)
  const start={expectedRevision:chosen.revision,requestId:randomUUID(),model}
  const active=store.organize(initial.id,start)
  const manual={values:{...initial.values,subject:'手工补充'},records:[],excluded:[],manualReset:true}
  expect(()=>store.patch(initial.id,{...manual,expectedRevision:active.revision}))
    .toThrowError(expect.objectContaining({code:'INTAKE_STALE'}))
  store.activate(active.run!.sessionId)
  store.progress(active.run!.id,'organizing',1)
  store.submit(active.run!.id,{values,refs:{coreQuestion:[fragment.id],goal:[fragment.id]}},[fragment])
  const review=store.draft(initial.id)
  expect(review.suggestions?.coreQuestion).toBe(values.coreQuestion)
  store.setConsent(false)
  const stale=store.patch(initial.id,{...patch,records:[],expectedRevision:review.revision})
  expect(stale.stage).toBe('stale')
  expect(()=>store.commit(initial.id,request(stale.revision))).toThrowError(expect.objectContaining({code:'INTAKE_STALE'}))
  expect(()=>store.patch(initial.id,{...manual,records:[folder],expectedRevision:stale.revision}))
    .toThrowError(expect.objectContaining({code:'DRAFT_INVALID'}))
  const reset=store.patch(initial.id,{...manual,expectedRevision:stale.revision})
  expect(reset).toMatchObject({stage:'editing',run:null,values:manual.values,sources:[],refs:{},excluded:[]})
  expect(reset.suggestions).toBeUndefined()
  expect(()=>store.organize(initial.id,start)).toThrowError(expect.objectContaining({code:'INTAKE_STALE'}))
  await fiber.dispose()
  const {store:restored}=await setup(root)
  expect(restored.draft(initial.id)).toEqual(reset)
  expect(restored.consent()).toBe(false)
  const edited={...manual.values,coreQuestion:'人工核对的问题'}
  const result=restored.commit(initial.id,{...request(reset.revision),values:edited})
  expect(restored.root(result.topicId)).toMatchObject({values:edited,refs:{}})
  expect(restored.links(result.topicId).items).toEqual([])
})

it('keeps empty topics empty, fences stale selections and revokes in-flight access independently per topic',async()=>{
  const {ws,store}=await setup()
  const topic=(title:string)=>{
    const d=store.create({title})
    return store.commit(d.id,{...request(d.revision),values:d.values,startChat:false}).topicId
  }
  const a=topic('甲'), b=topic('乙')
  expect(store.root(a)).toBeNull()
  expect(ws.listBindings()).toEqual([])
  store.setConsent(true)
  store.replaceLinks(a,0,[folder,history]); store.replaceLinks(b,0,[other])
  expect(()=>store.authorizePreview('topic',b,'s')).toThrow()
  const old=store.create({topicId:a})
  const run=store.organize(old.id,{expectedRevision:old.revision,requestId:'run',model}).run!
  expect(store.replaceLinks(a,1,[history])).toEqual([run.id])
  expect(store.input(run.id)).toBeUndefined()
  expect(()=>store.authorizePreview('draft',old.id,'a')).toThrow()
  expect(store.record('a')).toBeUndefined()
  expect(store.links(b).items[0]?.id).toBe('b')
  const newer=store.create({topicId:a})
  const second=store.organize(newer.id,{expectedRevision:newer.revision,requestId:'next',model}).run!
  expect(store.setConsent(false)).toEqual([second.id])
  expect(()=>store.authorizePreview('topic',a,'s')).toThrow()
  expect(store.authorizePreview('topic',b,'b')).toEqual(other)
  expect(store.replaceLinks(a,2,[])).toEqual([])
  const d=store.create({title:'暂存'})
  const p=store.patch(d.id,{expectedRevision:1,values:d.values,records:[folder],excluded:[]})
  const run3=store.organize(d.id,{expectedRevision:p.revision,requestId:'third',model}).run!
  const cancel=store.cancel(run3.id)
  store.discard(d.id,cancel.revision)
  expect(()=>store.draft(d.id)).toThrowError(expect.objectContaining({code:'INTAKE_NOT_FOUND'}))
  expect(ws.snapshot(undefined,true).topics.map(t=>t.title)).toEqual(['甲','乙'])
},20000)

it('prevents partial commits, preserves existing source links and requires a real local object to evolve a linked question',async()=>{
  const {ws,store}=await setup()
  const d=store.create({title:'同题'})
  const first=store.commit(d.id,{...request(1),startChat:false})
  const t=first.topicId
  const artifact=await ws.createObject('experiment',t,{title:'对照组实验'})
  const link=ws.questionCanvas.linkObjectToQuestion({topicId:t,objectId:artifact.id,questionId:first.rootId!,relation:'validates'})
  store.replaceLinks(t,0,[folder,other])
  const next=store.create({topicId:t})
  const changed=store.patch(next.id,{expectedRevision:1,records:[folder],values:next.values,excluded:[]})
  const edited={...request(changed.revision),values:{...values,title:'新标题',coreQuestion:'修改后的问题',subject:'夜跑者'}}
  expect(()=>store.commit(changed.id,edited)).toThrowError(expect.objectContaining({code:'QUESTION_TRIGGER_REQUIRED'}))
  expect(store.root(t)?.values.title).toBe('课题A')
  expect(()=>store.commit(changed.id,{...edited,triggerObjectId:'foreign'})).toThrow()
  const result=store.commit(changed.id,{...edited,triggerObjectId:artifact.id})
  expect(result.rootId).toBe(first.rootId)
  expect(result.sessionId).toBeNull()
  expect(store.links(t).items).toHaveLength(2)
  expect(store.root(t)).toMatchObject({version:2,values:edited.values})
  expect(store.root(t)?.history).toHaveLength(2)
  expect(ws.questionCanvas.snapshot(t).objectLinks[0]).toMatchObject({id:link.id,questionVersion:1})
  const stale=store.create({topicId:t})
  ws.questionCanvas.setQuestionFocusTier(first.rootId!,'active')
  expect(()=>store.commit(stale.id,request(stale.revision))).toThrowError(expect.objectContaining({code:'VERSION_CONFLICT'}))
},20000)

it('does not guess a root from Q0, accepts an explicit choice and refuses cross-topic choices',async()=>{
  const {ws,store}=await setup()
  for (const id of ['a','b']) {
    ws.upsertTopic({id,title:id,slug:id,updatedAt:1,phase:'ideating'})
    ws.questionCanvas.upsertQuestion({topicId:id,id:`${id}-q`,code:'Q0',title:'question',what:'original',why:'because',how:'experiment',progress:'ongoing'})
  }
  const d=store.create({topicId:'a'})
  expect(()=>store.commit(d.id,request(1))).toThrowError(expect.objectContaining({code:'QUESTION_CHOICE_REQUIRED'}))
  const patch={expectedRevision:1,values,records:[],excluded:[]}
  expect(()=>store.patch(d.id,{...patch,rootId:'b-q'})).toThrow()
  expect(store.rootInfo('a').candidates[0]).toMatchObject({id:'a-q',values:{coreQuestion:'original'},revision:1})
  expect(()=>store.patch(d.id,{...patch,rootId:'a-q',rootRevision:0})).toThrowError(expect.objectContaining({code:'VERSION_CONFLICT'}))
  const next=store.patch(d.id,{...patch,rootId:'a-q',rootRevision:1})
  store.commit(d.id,request(next.revision))
  expect(store.root('a')?.id).toBe('a-q')
  expect(ws.questionCanvas.getQuestion('a-q')?.versions[0]).toMatchObject({why:'because',how:'experiment',progress:'ongoing'})
  expect(store.root('b')).toBeNull()
})

it('upgrades v8 without replaying graph imports, preserving question, binding and root identity',async()=>{
  const {ws,root,fiber,store}=await setup()
  const d=store.create({title:'原课题'})
  const saved=store.commit(d.id,request(1))
  const manifest=ws.pathFor('manifest')
  const database=ws.pathFor('database')
  await fiber.dispose()
  const old=JSON.parse(readFileSync(manifest,'utf8'))
  writeFileSync(manifest,JSON.stringify({...old,schemaVersion:8}))
  const db=new DatabaseSync(database)
  db.exec('PRAGMA user_version=8; CREATE TABLE IF NOT EXISTS nodes(id TEXT PRIMARY KEY, topic TEXT, doc TEXT)')
  db.close()
  const reopened=await setup(root)
  expect(reopened.ws.getBinding(saved.sessionId!)?.topicId).toBe(saved.topicId)
  expect(reopened.store.root(saved.topicId)?.id).toBe(saved.rootId)
  expect(JSON.parse(readFileSync(manifest,'utf8'))).toMatchObject({rootId:old.rootId,schemaVersion:plugin.WORKSPACE_SCHEMA_VERSION})
  const backup=new DatabaseSync(`${database}.v8.backup`,{readOnly:true})
  try {expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(8)} finally {backup.close()}
},30000)

it('keeps an incomplete card across reopen and creates exactly one root after completion without another conversation',async()=>{
  const {store,root,fiber}=await setup()
  const initial=store.create({title:values.title})
  const partial={...values,coreQuestion:'',subject:'学生'}
  const input={...request(1),values:partial}
  const saved=store.commit(initial.id,input)
  expect(saved.rootId).toBeNull()
  expect(store.receiptFor(initial.id,input)).toEqual(saved)
  await fiber.dispose()
  const reopened=await setup(root)
  expect(reopened.ws.questionCanvas.snapshot(saved.topicId).questions).toHaveLength(0)
  const draft=reopened.store.create({topicId:saved.topicId})
  expect(draft.values).toEqual(partial)
  const stale=reopened.store.create({topicId:saved.topicId})
  const next=reopened.store.commit(draft.id,{...request(1),values:{...draft.values,coreQuestion:'研究问题'}})
  expect(next.sessionId).toBeNull()
  expect(reopened.store.root(saved.topicId)?.values).toEqual({...partial,coreQuestion:'研究问题'})
  expect(()=>reopened.store.commit(stale.id,request(1))).toThrowError(expect.objectContaining({code:'VERSION_CONFLICT'}))
  expect(reopened.ws.listBindings()).toHaveLength(1)
  const erase=reopened.store.create({topicId:saved.topicId})
  expect(()=>reopened.store.commit(erase.id,{...request(1),values:partial})).toThrowError(expect.objectContaining({code:'QUESTION_INVALID'}))
},20000)

it('does not relabel a later attempt as an earlier request, and withdraws the exact snapshot when dropped',async()=>{
  const {store}=await setup()
  const d=store.create({title:'临时草稿'})
  const current=store.patch(d.id,{expectedRevision:d.revision,records:[folder],values:d.values,excluded:[]})
  expect(store.contains(folder)).toBe(true)
  expect(store.contains({...folder,locator:'another'})).toBe(false)
  const start={expectedRevision:current.revision,requestId:'first',model}
  const a=store.organize(d.id,start)
  const cancelled=store.cancel(a.run!.id)
  const b=store.organize(d.id,{...start,expectedRevision:cancelled.revision,requestId:'second'})
  expect(()=>store.organize(d.id,start)).toThrowError(expect.objectContaining({code:'INTAKE_STALE'}))
  expect(store.input(b.run!.id)?.title).toBe('临时草稿')
  store.discard(d.id,b.revision)
  expect(store.contains(folder)).toBe(false)
  expect(store.pending()).toEqual([])
})

it('continues an incomplete digest with accumulated coverage and preserved citations',async()=>{
  const {store}=await setup()
  store.setConsent(true)
  const initial=store.create({title:values.title})
  const chosen=store.patch(initial.id,{expectedRevision:initial.revision,values:initial.values,records:[history],excluded:[]})
  const first=store.organize(initial.id,{expectedRevision:chosen.revision,requestId:'digest-one',model}).run!
  store.activate(first.sessionId)
  const preliminary={total:2,covered:0,uncovered:1,complete:false,
    sources:[{sourceId:'s',total:2,covered:0,selected:1,uncovered:1,reason:'SOURCE_TRUNCATED'}],
    samples:[{sourceId:'s',label:'第 4 回合'}]}
  store.progress(first.id,'organizing',1,0,'SOURCE_TRUNCATED',preliminary)
  const reviewed={total:2,covered:1,uncovered:1,complete:false,
    sources:[{sourceId:'s',total:2,covered:1,selected:1,uncovered:1,reason:'SOURCE_TRUNCATED'}],
    samples:[{sourceId:'s',label:'第 4 回合'}]}
  store.submit(first.id,{values,refs:{coreQuestion:['fragment'],goal:['fragment']}},[fragment],reviewed)
  const review=store.draft(initial.id)
  expect(review.run).toMatchObject({stage:'review',coverage:reviewed})
  const next=store.organize(initial.id,{expectedRevision:review.revision,requestId:'digest-two',model,continuation:true}).run!
  expect(store.input(next.id)).toMatchObject({covered:['fragment'],previous:{...values,title:values.title}})
  expect(store.draft(initial.id).suggestions).toEqual(values)
  store.activate(next.sessionId)
  const more={...fragment,id:'fragment-2',label:'第 5 回合',text:'SECOND'}
  store.progress(next.id,'organizing',1,0,undefined,{...reviewed,covered:1,uncovered:1,complete:false})
  const completed={total:2,covered:2,uncovered:0,complete:true,
    sources:[{sourceId:'s',total:2,covered:2,selected:1,uncovered:0,reason:null}],samples:[]}
  store.submit(next.id,{values:{...values,subject:'新增对象'},refs:{subject:['fragment-2']}},[more],completed)
  const final=store.draft(initial.id)
  expect(final.run).toMatchObject({stage:'review',coverage:completed})
  expect(final.refs.coreQuestion?.[0]).toMatchObject({id:'fragment'})
  expect(final.refs.goal?.[0]).toMatchObject({id:'fragment'})
  expect(final.refs.subject).toMatchObject([{id:'fragment-2'}])
  expect(()=>store.organize(initial.id,{expectedRevision:final.revision,requestId:'digest-three',model,continuation:true}))
    .toThrowError(expect.objectContaining({code:'INTAKE_STALE'}))
  const restarted=store.organize(initial.id,{expectedRevision:final.revision,requestId:'digest-three',model}).run!
  expect(store.input(restarted.id)?.covered).toEqual([])
  expect(store.input(restarted.id)?.previous).toBeUndefined()
  expect(store.draft(initial.id).suggestions).toBeUndefined()
})

it('keeps the reviewed coverage when a continuation fails before submitting',async()=>{
  const {store}=await setup()
  store.setConsent(true)
  const initial=store.create({title:values.title})
  const chosen=store.patch(initial.id,{expectedRevision:initial.revision,values:initial.values,records:[history],excluded:[]})
  const first=store.organize(initial.id,{expectedRevision:chosen.revision,requestId:'review-base',model}).run!
  store.activate(first.sessionId)
  const reviewed={total:2,covered:1,uncovered:1,complete:false,
    sources:[{sourceId:'s',total:2,covered:1,selected:1,uncovered:1,reason:'SOURCE_TRUNCATED'}],
    samples:[{sourceId:'s',label:'第 4 回合'}]}
  store.progress(first.id,'organizing',1,0,'SOURCE_TRUNCATED',reviewed)
  store.submit(first.id,{values,refs:{coreQuestion:['fragment'],goal:['fragment']}},[fragment],reviewed)
  const review=store.draft(initial.id)
  const next=store.organize(initial.id,{expectedRevision:review.revision,requestId:'review-fail',model,continuation:true}).run!
  store.fail(next.id,'MODEL_UNAVAILABLE')
  const failed=store.draft(initial.id)
  expect(failed.stage).toBe('blocked')
  expect(failed.suggestions).toEqual(values)
  const saved=store.commit(initial.id,{expectedRevision:failed.revision,requestId:'review-commit',values,confirmQuestion:true,startChat:false})
  expect(store.root(saved.topicId)?.history[0]?.coverage).toEqual(reviewed)
})
