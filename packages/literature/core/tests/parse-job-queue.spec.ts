import * as agents from '@werden-science/dsh-agents'
import * as literature from '../src/index.ts'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as workspace from '@werden-science/dsh-workspace'
import { ParseJobQueue, parseSourceStamp } from '../src/parse-job-queue.ts'
import { hash } from '../src/fulltext.ts'
import { runPaperParsePipeline } from '../src/parse-tools.ts'

function pdf(text:string) {
  const stream=`BT /F1 12 Tf 30 90 Td (${text}) Tj ET`, objects=[
    '<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 150] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let body='%PDF-1.4\n';const offsets=[0]
  for(const [i,obj] of objects.entries()){offsets.push(body.length);body+=`${i+1} 0 obj\n${obj}\nendobj\n`}
  const xref=body.length;body+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body)
}

describe('durable parse worker',()=>{
  it.each([{ candidates: [] }, { candidates: ['custom-python'] }])('persists an explicit Python candidate list ($candidates)', async ({ candidates }) => {
    const root = mkdtempSync(join(tmpdir(), 'parse-python-options-')), ctx = new Context()
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      const queue = new ParseJobQueue(ctx, ws, { pythonCandidates: candidates })
      try {
        const { request } = queue.enqueue({ sourceId: 'paper', sourceStamp: 'stamp', sessionId: 'session', topicId: 'topic' })
        expect(ws.parseRequests.get(request.jobId)?.optionsSnapshot).toHaveProperty('pythonCandidates', candidates)
      } finally {
        await queue.dispose()
      }
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true, maxRetries: 5 })
    }
  })
  it('returns durable request immediately and persists degraded pipeline completion',async()=>{
    const root=mkdtempSync(join(tmpdir(),'parse-worker-')),ctx=new Context()
    try{
      await ctx.plugin(workspace,{dataRoot:root}).await()
      const ws=ctx.werdenWorkspace
      ws.upsertTopic({id:'topic',slug:'topic',title:'Topic',phase:'surveying',updatedAt:0})
      const paper=ws.paperCatalog.import({source:'crossref',sourceId:'worker-test',title:'worker',doi:null,pmid:null,arxiv:null,authors:[],year:null,url:''},'topic')
      const bytes=pdf('worker parse input'),dir=join(ws.pathFor('librarySourcePapers'),paper.paperId)
      mkdirSync(dir,{recursive:true});writeFileSync(join(dir,'source.pdf'),bytes)
      ws.bindSession({sessionId:'session',topicId:'topic',presetId:'werden-literature',title:'test'})
      ctx.provide('workspaceRegistry', { create: async () => ({id:'science-root'}) })
      ctx.provide('sessionController', {create: async (request:unknown) => request} as never)
      await ctx.plugin(agents).await()
      const fiber=ctx.plugin(literature,{autoOrganize:false,pythonCommand:'/custom/python3'})
      await fiber.await()
      const tools=ctx.werdenAgents.listDomains().find(d=>d.presetId==='werden-literature')!.tools
      const exec={agent:{id:'session'},signal:new AbortController().signal} as Parameters<typeof tools[number]['execute']>[1]
      const parse=tools.find(t=>t.name==='werden_paper_parse')!
      const status=tools.find(t=>t.name==='werden_paper_parse_status')!
      const receipt=await parse.execute({paperId:paper.paperId},exec) as {jobId:string}
      expect(receipt).toMatchObject({queued:true,alreadyActive:false,stage:'queued'})
      expect(receipt).not.toHaveProperty('parseId')
      const request=ws.parseRequests.get(receipt.jobId)!
      expect(request.optionsSnapshot).toMatchObject({pythonCommand:'/custom/python3'})
      expect(request.optionsSnapshot).not.toHaveProperty('pythonCandidates')
      await vi.waitFor(async()=>expect(await status.execute({jobId:receipt.jobId},exec)).toMatchObject({status:'degraded',extractor:'pdfjs-basic',reason:'MINERU_NOT_CONFIGURED',parseId:expect.any(String)}),{timeout:30000})
      expect(ws.parseRequests.get(receipt.jobId)?.sourceSha256).toBe(hash(bytes))
      await fiber.dispose()
      expect(ctx.werdenAgents.listDomains().some(d=>d.presetId==='werden-literature')).toBe(false)
      const follow=ws.parseRequests.create({sourceId:paper.paperId,sourceSha256:'',sourceStamp:await parseSourceStamp(dir),sessionId:'session',topicId:'topic',optionsSnapshot:{pythonCommand:'/captured/python3'}}).request
      expect(follow.status).toBe('queued')
      const livePreferences=vi.spyOn(ws.preferences,'getPreferences')
      const restored=ctx.plugin(literature,{autoOrganize:false,pythonCommand:'/changed/python3'})
      await restored.await()
      const restoredStatus=ctx.werdenAgents.listDomains().find(d=>d.presetId==='werden-literature')!.tools.find(t=>t.name==='werden_paper_parse_status')!
      await expect(restoredStatus.execute({jobId:receipt.jobId},exec)).resolves.toMatchObject({status:'degraded',parseId:expect.any(String)})
      await vi.waitFor(async()=>expect(await restoredStatus.execute({jobId:follow.jobId},exec)).toMatchObject({status:'degraded',parseId:expect.any(String)}),{timeout:30000})
      expect(ws.parseRequests.get(follow.jobId)?.optionsSnapshot).toEqual({pythonCommand:'/captured/python3'})
      expect(livePreferences).not.toHaveBeenCalled()
      ws.bindSession({sessionId:'other-session',topicId:'topic',presetId:'werden-literature',title:'other'})
      const foreign={...exec,agent:{id:'other-session'}} as typeof exec
      await expect(restoredStatus.execute({jobId:receipt.jobId},foreign)).rejects.toMatchObject({code:'PARSE_REQUEST_FORBIDDEN'})
      await restored.dispose()
    }finally{await ctx.fiber.dispose();try{rmSync(root,{recursive:true,force:true})}catch(error){if(!['EBUSY','EPERM'].includes((error as NodeJS.ErrnoException).code??''))throw error}}
  },70000)

  it('reconciles a completed publication after the last attempt loses its finish commit', async () => {
    const root=mkdtempSync(join(tmpdir(),'parse-publish-recovery-')),ctx=new Context()
    try {
      await ctx.plugin(workspace,{dataRoot:root}).await()
      const ws=ctx.werdenWorkspace
      ws.upsertTopic({id:'topic',slug:'topic',title:'Topic',phase:'surveying',updatedAt:0})
      const paper=ws.paperCatalog.import({source:'crossref',sourceId:'recovery-test',title:'recovery',doi:null,pmid:null,arxiv:null,authors:[],year:null,url:''},'topic')
      const path=join(ws.pathFor('librarySourcePapers'),paper.paperId), bytes=pdf('recover this evidence')
      mkdirSync(path,{recursive:true});writeFileSync(join(path,'source.pdf'),bytes)
      const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
      const credentials=vi.fn(async()=>undefined).mockImplementationOnce(async()=>{ entered.resolve(); await release.promise; return undefined })
      ctx.provide('credentials',{resolve:credentials} as never)
      const {request}=ws.parseRequests.create({sourceId:paper.paperId,sourceSha256:hash(bytes),sourceStamp:await parseSourceStamp(path),sessionId:'session',topicId:'topic',optionsSnapshot:{pythonCandidates:[]}})
      const first=ws.parseRequests.claim(request.jobId,10,100)!
      ws.parseRequests.retry(request.jobId,first.claimToken,'PAPER_PARSE_FAILED','test',3,101)
      const second=ws.parseRequests.claim(request.jobId,10,60_101)!
      ws.parseRequests.retry(request.jobId,second.claimToken,'PAPER_PARSE_FAILED','test',3,60_102)
      const bound=vi.spyOn(ws.parseRequests,'bindSourceSha')
      const finish=vi.spyOn(ws.parseRequests,'finish').mockImplementationOnce(jobId=>ws.parseRequests.get(jobId)!)
      const autoparse = runPaperParsePipeline({ctx,ws,paperId:paper.paperId,expectedSourceSha256:hash(bytes),options:{pythonCandidates:['auto-only']},signal:new AbortController().signal})
      void autoparse.catch(() => undefined)
      const queue=new ParseJobQueue(ctx,ws,{pythonCandidates:['runtime-default']})
      try {
        await entered.promise
        await vi.waitFor(()=>expect(bound).toHaveBeenCalledWith(request.jobId,expect.any(String),hash(bytes)),{timeout:3000})
        expect(ws.parseRequests.get(request.jobId)).toMatchObject({status:'running',attempts:3})
        expect(credentials).toHaveBeenCalledTimes(1)
        expect(finish).not.toHaveBeenCalled()
        release.resolve()
        const automatic = await autoparse
        expect(automatic.parseId).not.toBe(request.jobId)
        // Suppress only the durable finish commit, as if the process stopped after publishing.
        await vi.waitFor(()=>expect(finish).toHaveBeenCalledOnce(),{timeout:30000})
        expect(ws.parseRequests.get(request.jobId)).toMatchObject({status:'running',attempts:3})
        const anchors=ws.evidence.anchors(request.jobId)
        expect(anchors).toHaveLength(1)
        const saved=join(ws.pathFor('libraryDerived'),paper.paperId,'parse')
        expect(readdirSync(saved).sort()).toEqual([automatic.parseId, request.jobId].sort())
        await queue.dispose()
        const lease=ws.parseRequests.get(request.jobId)!.leaseUntil!
        const now=Date.now
        const clock=vi.spyOn(Date,'now').mockImplementation(()=>Math.max(now(),lease))
        const restarted=new ParseJobQueue(ctx,ws,{})
        try {
          await vi.waitFor(()=>expect(ws.parseRequests.get(request.jobId)).toMatchObject({status:'degraded',parseId:request.jobId,attempts:3}),{timeout:10000})
        } finally { await restarted.dispose();clock.mockRestore() }
        expect(ws.evidence.anchors(request.jobId)).toEqual(anchors)
        expect(readdirSync(saved).sort()).toEqual([automatic.parseId, request.jobId].sort())
        expect(credentials).toHaveBeenCalledTimes(2)
      } finally { release.resolve(); finish.mockRestore(); bound.mockRestore();await queue.dispose();await Promise.allSettled([autoparse]) }
    } finally { await ctx.fiber.dispose();rmSync(root,{recursive:true,force:true,maxRetries:5}) }
  },50000)

  it.each([false,true])('serializes incompatible automatic and durable publishers (durable first: %s)', async durableFirst => {
    const root=mkdtempSync(join(tmpdir(),'parse-overlap-')),ctx=new Context()
    const firstEntered=Promise.withResolvers<void>(), release=Promise.withResolvers<void>()
    const pending: Promise<unknown>[]=[]
    try {
      await ctx.plugin(workspace,{dataRoot:root}).await()
      const ws=ctx.werdenWorkspace
      ws.upsertTopic({id:'topic',slug:'topic',title:'Topic',phase:'surveying',updatedAt:0})
      const paper=ws.paperCatalog.import({source:'crossref',sourceId:'overlap',title:'overlap',doi:null,pmid:null,arxiv:null,authors:[],year:null,url:''},'topic')
      const path=join(ws.pathFor('librarySourcePapers'),paper.paperId), bytes=pdf('one source, separate parse identities')
      mkdirSync(path,{recursive:true});writeFileSync(join(path,'source.pdf'),bytes)
      const resolve=vi.fn(async()=>undefined).mockImplementationOnce(async()=>{firstEntered.resolve();await release.promise;return undefined})
      ctx.provide('credentials',{resolve} as never)
      const {request}=ws.parseRequests.create({sourceId:paper.paperId,sourceSha256:hash(bytes),sessionId:'session',topicId:'topic',optionsSnapshot:{pythonCandidates:[]}})
      const durable={requestId:request.jobId,frozenOptions:true,options:{pythonCandidates:[]}}
      const automatic={options:{pythonCandidates:['auto-only']}}
      const run=(config:typeof durable|typeof automatic, signal:AbortSignal)=>{
        const promise=runPaperParsePipeline({ctx,ws,paperId:paper.paperId,expectedSourceSha256:hash(bytes),sourceBytes:bytes,signal,...config})
        pending.push(promise);void promise.catch(()=>undefined);return promise
      }
      const first=run(durableFirst?durable:automatic,new AbortController().signal)
      await firstEntered.promise
      const waiter=new AbortController()
      const cancelled=run(durableFirst?automatic:durable,waiter.signal)
      const survivor=run(durableFirst?automatic:durable,new AbortController().signal)
      const reason=new DOMException('waiting subscriber aborted','AbortError')
      waiter.abort(reason)
      await expect(cancelled).rejects.toBe(reason)
      expect(resolve).toHaveBeenCalledTimes(1)
      release.resolve()
      const [a,b]=await Promise.all([first,survivor])
      expect((durableFirst?a:b).parseId).toBe(request.jobId)
      expect((durableFirst?b:a).parseId).not.toBe(request.jobId)
      expect(resolve).toHaveBeenCalledTimes(2)
      expect(readdirSync(join(ws.pathFor('libraryDerived'),paper.paperId,'parse')).sort()).toEqual([a.parseId,b.parseId].sort())
    } finally { release.resolve(); await Promise.allSettled(pending); await ctx.fiber.dispose(); rmSync(root,{recursive:true,force:true,maxRetries:5}) }
  },20000)

  it('resumes a filesystem checkpoint published before the evidence transaction', async () => {
    const root=mkdtempSync(join(tmpdir(),'parse-pending-recovery-')),ctx=new Context()
    try {
      await ctx.plugin(workspace,{dataRoot:root}).await()
      const ws=ctx.werdenWorkspace
      ws.upsertTopic({id:'topic',slug:'topic',title:'Topic',phase:'surveying',updatedAt:0})
      const paper=ws.paperCatalog.import({source:'crossref',sourceId:'pending-test',title:'pending',doi:null,pmid:null,arxiv:null,authors:[],year:null,url:''},'topic')
      const path=join(ws.pathFor('librarySourcePapers'),paper.paperId),bytes=pdf('original source')
      mkdirSync(path,{recursive:true});writeFileSync(join(path,'source.pdf'),bytes)
      const sha=hash(bytes)
      const {request}=ws.parseRequests.create({sourceId:paper.paperId,sourceSha256:sha,sourceStamp:await parseSourceStamp(path),sessionId:'session',topicId:'topic',optionsSnapshot:{}})
      const saved=join(ws.pathFor('libraryDerived'),paper.paperId,'parse'),dir=join(saved,request.jobId)
      mkdirSync(join(dir,'figures'),{recursive:true})
      writeFileSync(join(dir,'.pipeline-pending'),'')
      writeFileSync(join(dir,'manifest.json'),JSON.stringify({paperId:paper.paperId,parseId:request.jobId,sourceSha256:sha,quality:'text-only',extractor:'pdfjs-basic',reason:'MINERU_NOT_CONFIGURED'}))
      writeFileSync(join(dir,'full.md'),'already extracted text')
      writeFileSync(join(dir,'blocks.json'),JSON.stringify([{text:'already extracted text',kind:'text',page:1,bbox:null}]))
      writeFileSync(join(dir,'preparation.json'),JSON.stringify({crops:[],warnings:[]}))
      expect(ws.evidence.anchors(request.jobId)).toHaveLength(0)
      const credentials=vi.fn(async()=>undefined)
      ctx.provide('credentials',{resolve:credentials} as never)
      const queue=new ParseJobQueue(ctx,ws,{})
      try {
        await vi.waitFor(()=>expect(ws.parseRequests.get(request.jobId)).toMatchObject({status:'degraded',parseId:request.jobId,blockCount:1}))
        expect(ws.evidence.anchors(request.jobId)).toMatchObject([{text:'already extracted text'}])
        expect(readdirSync(saved)).toEqual([request.jobId])
        expect(readdirSync(dir)).not.toContain('.pipeline-pending')
        expect(credentials).not.toHaveBeenCalled()
      } finally {await queue.dispose()}
    } finally {await ctx.fiber.dispose();rmSync(root,{recursive:true,force:true,maxRetries:5})}
  })

  it('stops the publisher before handing its claim back for an immediate restart', async () => {
    const root = mkdtempSync(join(tmpdir(), 'parse-worker-release-')), ctx = new Context()
    const release = Promise.withResolvers<void>()
    try {
      await ctx.plugin(workspace, { dataRoot: root }).await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({id:'topic',slug:'topic',title:'Topic',phase:'surveying',updatedAt:0})
      const paper = ws.paperCatalog.import({source:'crossref',sourceId:'stop-test',title:'stop',doi:null,pmid:null,arxiv:null,authors:[],year:null,url:''},'topic')
      const dir = join(ws.pathFor('librarySourcePapers'),paper.paperId), bytes = pdf('resume immediately')
      mkdirSync(dir,{recursive:true}); writeFileSync(join(dir,'source.pdf'),bytes)
      const credentials = vi.fn(async () => undefined).mockImplementationOnce(async () => {
        await release.promise
        return undefined
      })
      ctx.provide('credentials',{resolve:credentials} as never)
      const queue = new ParseJobQueue(ctx,ws,{})
      const {request} = queue.enqueue({sourceId:paper.paperId,sourceStamp:await parseSourceStamp(dir),sessionId:'session',topicId:'topic'})
      try {
        await vi.waitFor(() => expect(credentials).toHaveBeenCalledOnce(), {timeout:10000})
        const stopped = queue.dispose()
        await new Promise<void>(resolve => setImmediate(resolve))
        expect(ws.parseRequests.get(request.jobId)).toMatchObject({status:'running',attempts:1})
        release.resolve()
        await stopped
        expect(ws.parseRequests.get(request.jobId)).toMatchObject({
          status:'queued',attempts:0,leaseUntil:null,claimToken:null,sourceSha256:hash(bytes),nextAttemptAt:0,
        })
      } finally { release.resolve(); await queue.dispose() }
      const restarted = new ParseJobQueue(ctx,ws,{})
      try {
        await vi.waitFor(() => expect(ws.parseRequests.get(request.jobId)).toMatchObject({
          status:'degraded',attempts:1,parseId:request.jobId,reason:'MINERU_NOT_CONFIGURED',
        }), {timeout:15000})
      } finally { await restarted.dispose() }
    } finally { await ctx.fiber.dispose(); rmSync(root,{recursive:true,force:true,maxRetries:5}) }
  },30000)

  it('does not parse a replaced source after recovery', async () => {
    const root=mkdtempSync(join(tmpdir(),'parse-worker-stop-')),ctx=new Context()
    try {
      await ctx.plugin(workspace,{dataRoot:root}).await()
      const ws=ctx.werdenWorkspace
      ws.upsertTopic({id:'topic',slug:'topic',title:'Topic',phase:'surveying',updatedAt:0})
      const paper=ws.paperCatalog.import({source:'crossref',sourceId:'stale-test',title:'stale',doi:null,pmid:null,arxiv:null,authors:[],year:null,url:''},'topic')
      const path=join(ws.pathFor('librarySourcePapers'),paper.paperId)
      mkdirSync(path,{recursive:true});writeFileSync(join(path,'source.pdf'),pdf('before'))
      const {request}=ws.parseRequests.create({sourceId:paper.paperId,sourceSha256:'',sourceStamp:await parseSourceStamp(path),sessionId:'session',topicId:'topic',optionsSnapshot:{}})
      writeFileSync(join(path,'source.pdf'),pdf('different source'))
      const queue=new ParseJobQueue(ctx,ws,{})
      try {
        await vi.waitFor(()=>expect(ws.parseRequests.get(request.jobId)).toMatchObject({status:'failed',errorCode:'SOURCE_CHANGED',attempts:1,parseId:null}))
      } finally { await queue.dispose() }
    } finally { await ctx.fiber.dispose();rmSync(root,{recursive:true,force:true,maxRetries:5}) }
  })
})
