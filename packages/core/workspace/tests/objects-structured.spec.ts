import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

const idea = (goal:string) => ({schemaVersion:1,context:{goal,stage:'diverging'},candidates:[],scorecards:[],iterations:[],selected:[]})
async function fixture(run:(ctx:Context, root:string)=>Promise<void>) {
  const root=mkdtempSync(join(tmpdir(),'werden-b1-objects-'))
  const ctx=new Context()
  try {
    await ctx.plugin(workspace,{dataRoot:root}).await()
    ctx.werdenWorkspace.upsertTopic({id:'t',slug:'t',title:'topic',phase:'writing',updatedAt:0})
    await run(ctx,root)
  } finally {
    await ctx.fiber.dispose()
    expect(ctx.get('werdenObjects')).toBeUndefined()
    rmSync(root,{recursive:true,force:true})
  }
}

it('validates a canonical document before journaling and rolls back source and summary together',()=>fixture(async(ctx)=>{
  const s=ctx.werdenObjects, {id}=await s.create('idea','t')
  await s.saveVersion(id,0) // v1 predates a structured draft
  await expect(s.writeStructuredDoc(id,'idea',idea('first'),1)).resolves.toMatchObject({body:{headline:'first'},draftRevision:2})
  await s.saveVersion(id,2)
  await expect(s.writeDraft(id,'idea.json','{"schemaVersion":1}',3)).rejects.toMatchObject({code:'INVALID_OBJECT_DOCUMENT'})
  await expect(s.writeDraft(id,'IDEA.JSON','{}',3)).rejects.toMatchObject({code:'INVALID_NAME'})
  await expect(s.updateBody(id,{fake:'summary'},3)).rejects.toMatchObject({code:'DERIVED_BODY'})
  await expect(s.writeStructuredDoc(id,'survey',{},3)).rejects.toMatchObject({code:'INVALID_OBJECT_DOCUMENT'})
  await s.writeDraft(id,'idea.json',JSON.stringify(idea('second')),3)
  await expect(s.writeStructuredDoc(id,'idea',idea('lost'),3)).rejects.toMatchObject({code:'VERSION_CONFLICT'})
  expect(await s.rollback(id,2,4)).toMatchObject({currentVersion:3,body:{headline:'first'}})
  expect(JSON.parse(await s.read(id,'idea.json',3))).toEqual(idea('first'))
  expect((await s.rollback(id,1,5)).body).toEqual({})
  expect((await s.inspect(id)).draftFiles).toEqual([])
}))

it('recovers the summary when a canonical draft rename preceded a process interruption',()=>fixture(async(ctx,root)=>{
  const s=ctx.werdenObjects, {id}=await s.create('idea','t')
  const dir=join(root,'objects',id), text=JSON.stringify(idea('recovered'))
  writeFileSync(join(dir,'draft','idea.json'),text)
  writeFileSync(join(dir,'.write.json'),JSON.stringify({folder:'draft',name:'idea.json',stage:`.draft-${randomUUID()}`,revision:0,hash:createHash('sha256').update(text).digest('hex')}))
  expect(await s.inspect(id)).toMatchObject({draftRevision:1,body:{headline:'recovered'}})
  expect(JSON.parse(readFileSync(join(dir,'object.json'),'utf8')).body.headline).toBe('recovered')
}))

it('lists nested sources and attachments; refuses invalid paths and never follows a directory junction',()=>fixture(async(ctx,root)=>{
  const s=ctx.werdenObjects, {id}=await s.create('experiment','t')
  for(const bad of ['../../escape','a/b/c/d/e','a//b','/absolute','C:/root','a/aux.md','bad\\name','a/name.','a/.hidden','abc:ads']) {
    await expect(s.writeDraft(id,bad,'x',0)).rejects.toMatchObject({code:'INVALID_NAME'})
  }
  await s.writeDraft(id,'scripts/one/two/a.py','pass',0)
  await s.writeAsset(id,'renders/image.png',Buffer.from([0,127,255]),1)
  mkdirSync(join(root,'objects',id,'draft','tavottofile','versions','d_1.vx','s'),{recursive:true})
  writeFileSync(join(root,'objects',id,'draft','tavottofile','versions','d_1.vx','s','snap.json'),'{}')
  expect(await s.inspect(id)).toMatchObject({draftFiles:['scripts/one/two/a.py'],assetFiles:['renders/image.png']})
  expect([...await s.readAssetBytes(id,'renders/image.png')]).toEqual([0,127,255])
  expect((await s.readDeliverable(id,undefined,true)).files).toContainEqual({name:'scripts/one/two/a.py',text:'pass',version:0})
  await s.saveVersion(id,2)
  expect(await s.read(id,'scripts/one/two/a.py',1)).toBe('pass')
  const outside=join(root,'outside');mkdirSync(outside);writeFileSync(join(outside,'p.txt'),'original')
  symlinkSync(outside,join(root,'objects',id,'draft','escape'),process.platform==='win32'?'junction':'dir')
  expect((await s.inspect(id)).draftFiles).toEqual(['scripts/one/two/a.py'])
  await expect(s.writeDraft(id,'escape/p.txt','changed',3)).rejects.toMatchObject({code:'OBJECT_LINK'})
  await expect(s.read(id,'escape/p.txt')).rejects.toMatchObject({code:'OBJECT_LINK'})
  await expect(s.saveVersion(id,3)).rejects.toMatchObject({code:'OBJECT_LINK'})
  expect(readFileSync(join(outside,'p.txt'),'utf8')).toBe('original')
}))

it('tracks input changes against link or document baselines and restores historical baselines on rollback',()=>fixture(async(ctx)=>{
  const s=ctx.werdenObjects, {id:src}=await s.create('experiment','t'), {id:dst}=await s.create('idea','t')
  ctx.werdenWorkspace.upsertObjectEdge({id:'e',fromObjectId:src,toObjectId:dst,relation:'evidences'})
  expect(await s.computeUpstreamStale(dst)).toEqual([])
  await s.writeStructuredDoc(dst,'idea',idea('first'),0);await s.saveVersion(dst,1)
  await s.writeDraft(src,'results/table.csv','hello',0)
  expect(await s.computeUpstreamStale(dst)).toMatchObject([{upstreamObjectId:src,edgeId:'e',reason:'content_changed',depth:1,path:[dst,src]}])
  await s.saveVersion(src,1)
  expect(await s.computeUpstreamStale(dst)).toMatchObject([{upstreamObjectId:src,edgeId:'e',reason:'version_changed',depth:1,path:[dst,src]}])
  await s.writeStructuredDoc(dst,'idea',idea('updated'),2)
  expect(await s.computeUpstreamStale(dst)).toEqual([])
  await s.rollback(dst,1,3)
  expect((await s.computeUpstreamStale(dst))[0]?.reason).toBe('version_changed')
}))

it('walks upstream dependencies to depth three, without cycle or cross-topic false positives',()=>fixture(async(ctx)=>{
  const s=ctx.werdenObjects, ws=ctx.werdenWorkspace
  ws.upsertTopic({id:'u',slug:'u',title:'other',phase:'writing',updatedAt:0})
  const {id:a}=await s.create('experiment','t'), {id:b}=await s.create('dataset','t'), {id:m}=await s.create('figure','t')
  const {id:top}=await s.create('manuscript','t'), {id:c}=await s.create('survey','t'), {id:foreign}=await s.create('figure','u')
  ws.upsertObjectEdge({id:'b-a',fromObjectId:b,toObjectId:a,relation:'evidences',createdInTopicId:'t'})
  ws.upsertObjectEdge({id:'a-m',fromObjectId:a,toObjectId:m,relation:'evidences',createdInTopicId:'t'})
  ws.upsertObjectEdge({id:'m-top',fromObjectId:m,toObjectId:top,relation:'evidences',createdInTopicId:'t'})
  ws.upsertObjectEdge({id:'c-b',fromObjectId:c,toObjectId:b,relation:'cites',createdInTopicId:'t'})
  ws.upsertObjectEdge({id:'top-a',fromObjectId:top,toObjectId:a,relation:'tests',createdInTopicId:'t'})
  ws.upsertObjectEdge({id:'foreign-a',fromObjectId:foreign,toObjectId:a,relation:'cites',createdInTopicId:'u'})
  expect(await s.computeUpstreamStale(top)).toEqual([])
  await s.writeDraft(a,'results/a.csv','a',0)
  expect(await s.computeUpstreamStale(top,{maxDepth:1})).toEqual([])
  expect(await s.computeUpstreamStale(top)).toMatchObject([{upstreamObjectId:a,edgeId:'m-top',reason:'upstream_stale',depth:2,path:[top,m,a]}])
  await s.writeDraft(b,'data/b.csv','b',0)
  const three=await s.computeUpstreamStale(top)
  expect(three).toContainEqual(expect.objectContaining({upstreamObjectId:a,depth:2,path:[top,m,a]}))
  expect(three).toContainEqual(expect.objectContaining({upstreamObjectId:b,edgeId:'m-top',reason:'upstream_stale',depth:3,path:[top,m,a,b]}))
  await s.writeDraft(c,'report/c.md','c',0)
  expect((await s.computeUpstreamStale(top)).some(r=>r.upstreamObjectId===c)).toBe(false)
  const cyclic=await s.computeUpstreamStale(a,{maxDepth:3})
  expect(cyclic.every(r=>r.path[0]===a&&new Set(r.path).size===r.path.length)).toBe(true)
  await s.writeDraft(foreign,'renders/f.png','f',0)
  expect((await s.computeUpstreamStale(a,{topicId:'t'})).some(r=>r.upstreamObjectId===foreign)).toBe(false)
  expect((await s.computeUpstreamStale(a)).some(r=>r.upstreamObjectId===foreign)).toBe(true)
  expect(await s.computeUpstreamStale(top,{maxDepth:9})).toEqual(await s.computeUpstreamStale(top,{maxDepth:3}))
}))
