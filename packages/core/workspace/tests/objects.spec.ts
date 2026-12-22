import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect,it } from 'vitest'
import * as workspace from '../src/index.ts'
it('materializes a committed reservation after restart without assigning a second object to the node',async()=>{
 const root=mkdtempSync(join(tmpdir(),'werden-reservation-'));let ctx=new Context()
 try{await ctx.plugin(workspace,{dataRoot:root}).await();ctx.werdenWorkspace.upsertTopic({id:'t',slug:'sample',title:'Sample',phase:'surveying',updatedAt:0});ctx.werdenWorkspace.upsertNode({id:'n',topicId:'t',title:'Survey',kind:'literature',position:{x:0,y:0},status:'idle',artifactPaths:[],updatedAt:0})
  const id=ctx.werdenWorkspace.objectForNode('n')!
  expect(ctx.werdenWorkspace.topicObjectSnapshot('t').objects).toEqual([])
  await ctx.fiber.dispose()
 ctx=new Context();await ctx.plugin(workspace,{dataRoot:root}).await();expect(ctx.werdenObjects.objectForNode('n')).toBe(id);await ctx.werdenObjects.writeDraft(id,'report.md','recovered',0);expect(await ctx.werdenObjects.read(id,'report.md')).toBe('recovered');await expect(ctx.werdenObjects.create('survey','t','n')).rejects.toMatchObject({code:'OBJECT_BINDING_CONFLICT'})
 }finally{await ctx.fiber.dispose();rmSync(root,{recursive:true,force:true})}
})
it('finishes the shell update when a snapshot was already published before interruption',async()=>{
 const root=mkdtempSync(join(tmpdir(),'werden-freeze-'));let ctx=new Context();try{await ctx.plugin(workspace,{dataRoot:root}).await();ctx.werdenWorkspace.upsertTopic({id:'t',slug:'test',title:'Test',phase:'surveying',updatedAt:0});const o=await ctx.werdenObjects.create('survey','t');await ctx.werdenObjects.writeDraft(o.id,'report.md','snapshot',0);await ctx.fiber.dispose();const dir=join(root,'objects',o.id);cpSync(join(dir,'draft'),join(dir,'versions','1'),{recursive:true});writeFileSync(join(dir,'.freeze.json'),JSON.stringify({stage:`.version-${randomUUID()}`,version:1,revision:1}));ctx=new Context();await ctx.plugin(workspace,{dataRoot:root}).await();expect(await ctx.werdenObjects.read(o.id,'report.md',1)).toBe('snapshot');await expect(ctx.werdenObjects.writeDraft(o.id,'report.md','obsolete',1)).rejects.toMatchObject({code:'VERSION_CONFLICT'});await ctx.werdenObjects.writeDraft(o.id,'report.md','new',2);expect(await ctx.werdenObjects.read(o.id,'report.md',1)).toBe('snapshot')
 }finally{await ctx.fiber.dispose();rmSync(root,{recursive:true,force:true})}
})
it.each([true,false])('recovers a draft interrupted around rename (staged=%s)',async(staged)=>{
 const root=mkdtempSync(join(tmpdir(),'werden-draft-'));let ctx=new Context();try{await ctx.plugin(workspace,{dataRoot:root}).await();ctx.werdenWorkspace.upsertTopic({id:'t',title:'T',slug:'t',phase:'surveying',updatedAt:0});const o=await ctx.werdenObjects.create('survey','t');await ctx.fiber.dispose();const dir=join(root,'objects',o.id),stage=`.draft-${randomUUID()}`,name='report.md',text='accepted';writeFileSync(staged?join(dir,stage):join(dir,'draft',name),text);writeFileSync(join(dir,'.write.json'),JSON.stringify({stage,name,revision:0,hash:createHash('sha256').update(text).digest('hex')}));ctx=new Context();await ctx.plugin(workspace,{dataRoot:root}).await();await expect(ctx.werdenObjects.writeDraft(o.id,name,'stale',0)).rejects.toMatchObject({code:'VERSION_CONFLICT'});expect(await ctx.werdenObjects.read(o.id,name)).toBe(text)
 }finally{await ctx.fiber.dispose();rmSync(root,{recursive:true,force:true})}
})
it('resumes rollback after the previous draft was moved aside, then rejects an oversized attachment without advancing revision',async()=>{
 const root=mkdtempSync(join(tmpdir(),'werden-roll-'));let ctx=new Context();try{await ctx.plugin(workspace,{dataRoot:root}).await();ctx.werdenWorkspace.upsertTopic({id:'t',slug:'t',title:'T',phase:'writing',updatedAt:0});const o=await ctx.werdenObjects.create('survey','t');await ctx.werdenObjects.writeDraft(o.id,'report.md','frozen',0);await ctx.werdenObjects.saveVersion(o.id,1);await ctx.werdenObjects.writeDraft(o.id,'report.md','changed',2);await ctx.fiber.dispose();const dir=join(root,'objects',o.id),token=randomUUID();cpSync(join(dir,'versions','1'),join(dir,`.rollback-${token}`),{recursive:true});writeFileSync(join(dir,'.rollback.json'),JSON.stringify({token,revision:3,version:1}));renameSync(join(dir,'draft'),join(dir,`.previous-${token}`));ctx=new Context();await ctx.plugin(workspace,{dataRoot:root}).await();expect(await ctx.werdenObjects.read(o.id,'report.md',2)).toBe('frozen');expect(await ctx.werdenObjects.read(o.id,'report.md')).toBe('frozen');await expect(ctx.werdenObjects.writeAsset(o.id,'data.bin',new Uint8Array(64*1024*1024+1),4)).rejects.toMatchObject({code:'ASSET_LIMIT'});await ctx.werdenObjects.writeAsset(o.id,'data.bin',new Uint8Array([1,2]),4);expect([...readFileSync(join(dir,'assets','data.bin'))]).toEqual([1,2])
 }finally{await ctx.fiber.dispose();rmSync(root,{recursive:true,force:true})}
})
it('preserves a frozen report across conflicting edits, topic rename, and service restart',async()=>{
 const root=mkdtempSync(join(tmpdir(),'werden-object-'));let ctx=new Context()
 try{
  await ctx.plugin(workspace,{dataRoot:root}).await()
  const manifest=()=>JSON.parse(readFileSync(join(root,'.werden','manifest.json'),'utf8'));const rootId=manifest().rootId;expect(manifest().schemaVersion).toBe(workspace.WORKSPACE_SCHEMA_VERSION)
  const topic={id:'topic',title:'First',slug:'first',phase:'surveying' as const,updatedAt:1};ctx.werdenWorkspace.upsertTopic(topic)
  const o=await ctx.werdenObjects.create('survey',topic.id)
  const edits=await Promise.allSettled(['first','other'].map(text=>ctx.werdenObjects.writeDraft(o.id,'report.md',text,0)))
  expect(edits.map(e=>e.status)).toEqual(['fulfilled','rejected']);expect((edits[1] as PromiseRejectedResult).reason.code).toBe('VERSION_CONFLICT')
  await ctx.werdenObjects.saveVersion(o.id,1);await ctx.werdenObjects.writeDraft(o.id,'report.md','replacement',2);await ctx.werdenObjects.saveVersion(o.id,3);await ctx.werdenObjects.rollback(o.id,1,4)
  ctx.werdenWorkspace.upsertTopic({...topic,title:'Renamed',slug:'renamed'});await ctx.fiber.dispose();ctx=new Context();await ctx.plugin(workspace,{dataRoot:root}).await()
  expect(manifest().rootId).toBe(rootId);expect(await ctx.werdenObjects.read(o.id,'report.md',1)).toBe('first');expect(await ctx.werdenObjects.read(o.id,'report.md',2)).toBe('replacement');expect(await ctx.werdenObjects.read(o.id,'report.md',3)).toBe('first');expect(await ctx.werdenObjects.read(o.id,'report.md')).toBe('first')
  await expect(ctx.werdenObjects.delete(o.id,5)).rejects.toMatchObject({code:'OBJECT_NOT_EMPTY'});await ctx.werdenObjects.archive(o.id,5);await expect(ctx.werdenObjects.writeDraft(o.id,'report.md','lost',6)).rejects.toMatchObject({code:'OBJECT_ARCHIVED'})
 }finally{await ctx.fiber.dispose();rmSync(root,{recursive:true,force:true})}
}, 30_000) // Exercises multiple disk transactions and a full SQLite reopen, not a latency budget.
it('omits a planted draft symlink from inspection and refuses to read it',async()=>{
 const root=mkdtempSync(join(tmpdir(),'werden-link-'));const ctx=new Context()
 try{
  await ctx.plugin(workspace,{dataRoot:root}).await()
  ctx.werdenWorkspace.upsertTopic({id:'t',slug:'t',title:'T',phase:'surveying',updatedAt:0})
  const o=await ctx.werdenObjects.create('figure','t')
  await ctx.werdenObjects.writeDraft(o.id,'plot.svg','<svg/>',0)
  const draft=join(root,'objects',o.id,'draft')
  try{symlinkSync(join(draft,'plot.svg'),join(draft,'evil.svg'))}
  catch(error){const code=error&&typeof error==='object'&&'code' in error?String(error.code):'';if(code==='EPERM'||code==='EACCES')return;throw error}
  expect((await ctx.werdenObjects.inspect(o.id)).draftFiles).toEqual(['plot.svg'])
  await expect(ctx.werdenObjects.read(o.id,'evil.svg')).rejects.toMatchObject({code:'OBJECT_LINK'})
 }finally{await ctx.fiber.dispose();rmSync(root,{recursive:true,force:true})}
})
