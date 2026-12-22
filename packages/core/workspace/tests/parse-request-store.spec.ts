import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as workspace from '../src/index.ts'

describe('durable parse request store', () => {
  it('deduplicates active source work, fences ownership, snapshots options, recovers expired leases and keeps results immutable', async () => {
    const root=mkdtempSync(join(tmpdir(),'parse-requests-'))
    const ctx=new Context()
    try {
      await ctx.plugin(workspace,{dataRoot:root}).await()
      const ws=ctx.werdenWorkspace
      ws.upsertTopic({id:'topic-a',slug:'topic-a',title:'A',phase:'surveying',updatedAt:0})
      const input={sourceId:'paper-a',sourceSha256:'a'.repeat(64),sessionId:'session-a',topicId:'topic-a',optionsSnapshot:{extractor:'mineru',model:'v1'}}
      const {request}=ws.parseRequests.create(input)
      expect(ws.parseRequests.create(input)).toMatchObject({queued:false,request:{jobId:request.jobId}})
      expect(()=>ws.parseRequests.create({...input,optionsSnapshot:{model:"changed"}})).toThrow(expect.objectContaining({code:"PARSE_REQUEST_BUSY"}))
      expect(request).toMatchObject({status:'queued',sourceSha256:input.sourceSha256,optionsSnapshot:input.optionsSnapshot})
      expect(()=>ws.parseRequests.create({...input,sessionId:'session-b'})).toThrow(expect.objectContaining({code:'PARSE_REQUEST_FORBIDDEN'}))
      expect(()=>ws.parseRequests.create({...input,sourceSha256:'b'.repeat(64)})).toThrow(expect.objectContaining({code:'PARSE_REQUEST_BUSY'}))
      expect(()=>ws.parseRequests.get(request.jobId,{sessionId:'session-b',topicId:'topic-a'})).toThrow(expect.objectContaining({code:'PARSE_REQUEST_FORBIDDEN'}))
      const first=ws.parseRequests.claim(request.jobId,10,100)!
      expect(first.request).toMatchObject({status:'running',attempts:1,leaseUntil:110})
      expect(ws.parseRequests.renew(request.jobId,first.claimToken,10,108)).toBe(true)
      expect(ws.parseRequests.recoverExpired(110)).toBe(0)
      expect(ws.parseRequests.recoverExpired(118)).toBe(1)
      expect(ws.parseRequests.claim(request.jobId,10,119)).toBeNull()
      const second=ws.parseRequests.claim(request.jobId,100,60_118)!
      expect(second.request).toMatchObject({status:'running',attempts:2})
      expect(ws.parseRequests.finish(request.jobId,first.claimToken,{status:'failed',stage:'failed'})).toMatchObject({status:'running',attempts:2})
      expect(ws.parseRequests.retry(request.jobId,first.claimToken,'OLD','old',3,60_119)).toMatchObject({status:'running',attempts:2})
      const retry=ws.parseRequests.retry(request.jobId,second.claimToken,'MINERU_UNAVAILABLE','temporarily unavailable',3,60_119)
      expect(retry).toMatchObject({status:'queued',errorCode:'MINERU_UNAVAILABLE',attempts:2,nextAttemptAt:180_119})
      const third=ws.parseRequests.claim(request.jobId,10,180_119)!
      expect(ws.parseRequests.recoverExpired(180_129)).toBe(1)
      const done=ws.parseRequests.get(request.jobId)
      expect(done).toMatchObject({status:'failed',errorCode:'PARSE_LEASE_EXHAUSTED',attempts:3})
      expect(ws.parseRequests.finish(request.jobId,third.claimToken,{status:'completed',stage:'complete',parseId:'different'})).toEqual(done)
      const settlementEvents=()=>ws.eventsSince(0).filter(e=>e.type==='parse-request-settled').map(e=>e.payload)
      expect(settlementEvents()).toEqual([{jobId:request.jobId,sessionId:'session-a',topicId:'topic-a',status:'failed'}])
      const ready=ws.parseRequests.create({...input,sourceId:'paper-ready'}).request
      const readyClaim=ws.parseRequests.claim(ready.jobId,10,200)!
      ws.parseRequests.finish(ready.jobId,readyClaim.claimToken,{status:'completed',stage:'complete',parseId:'ready'},201)
      ws.parseRequests.finish(ready.jobId,readyClaim.claimToken,{status:'completed',stage:'complete',parseId:'duplicate'},202)
      const recovered=ws.parseRequests.create({...input,sourceId:'paper-recovered'}).request
      const recoveredClaim=ws.parseRequests.claim(recovered.jobId,10,210)!
      const payload={status:'degraded' as const,parseId:'recovered',extractor:'pdfjs-basic',quality:'text-only',blockCount:1,reason:'MINERU_NOT_CONFIGURED'}
      expect(ws.parseRequests.reconcileExpired(recovered.jobId,recoveredClaim.claimToken,220,payload,220)).toBe(true)
      expect(ws.parseRequests.reconcileExpired(recovered.jobId,recoveredClaim.claimToken,220,payload,221)).toBe(false)
      const exhausted=ws.parseRequests.create({...input,sourceId:'paper-retry-exhausted'}).request
      const exhaustedClaim=ws.parseRequests.claim(exhausted.jobId,10,250)!
      ws.parseRequests.retry(exhausted.jobId,exhaustedClaim.claimToken,'PAPER_PARSE_FAILED','test',1,251)
      expect(settlementEvents().map(e=>[e.jobId,e.status])).toEqual([[request.jobId,'failed'],[ready.jobId,'completed'],[recovered.jobId,'degraded'],[exhausted.jobId,'failed']])
      expect(ws.parseRequests.listSettled({sessionId:'other',topicId:'topic-a'})).toEqual([])
      const transactional=ws.parseRequests.create({...input,sourceId:'paper-rollback'}).request
      const transactionalClaim=ws.parseRequests.claim(transactional.jobId,10,300)!
      expect(()=>ws.transaction(()=>{
        ws.parseRequests.finish(transactional.jobId,transactionalClaim.claimToken,{status:'completed',stage:'complete',parseId:'rollback'},301)
        throw new Error('abort outer transaction')
      })).toThrow('abort outer transaction')
      expect(ws.parseRequests.get(transactional.jobId)?.status).toBe('running')
      expect(settlementEvents()).toHaveLength(4)
      await ctx.fiber.dispose()
      const restarted=new Context()
      try {
        await restarted.plugin(workspace,{dataRoot:root}).await()
        expect(restarted.werdenWorkspace.parseRequests.get(request.jobId,{sessionId:'session-a',topicId:'topic-a'})).toEqual(done)
        expect(restarted.werdenWorkspace.parseRequests.listSettled({sessionId:'session-a',topicId:'topic-a'})).toHaveLength(4)
      } finally { await restarted.fiber.dispose() }
    } finally {
      try { rmSync(root,{recursive:true,force:true}) }
      catch(error) { if(!['EBUSY','EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error }
    }
  })

  it('hands back only a live lease, preserving the final attempt and the source checkpoint', async () => {
    const root=mkdtempSync(join(tmpdir(),'parse-retry-cap-'))
    const ctx=new Context()
    try {
      await ctx.plugin(workspace,{dataRoot:root}).await()
      const ws=ctx.werdenWorkspace
      const input={sourceId:'paper-cap',sourceSha256:'c'.repeat(64),sessionId:'session',topicId:'topic',optionsSnapshot:{}}
      ws.upsertTopic({id:'topic',slug:'topic',title:'Topic',phase:'surveying',updatedAt:0})
      const {request}=ws.parseRequests.create(input)
      const first=ws.parseRequests.claim(request.jobId,10,100)!
      ws.parseRequests.retry(request.jobId,first.claimToken,'TEMP','first',3,101)
      const second=ws.parseRequests.claim(request.jobId,10,60_101)!
      ws.parseRequests.retry(request.jobId,second.claimToken,'TEMP','second',3,60_102)
      const third=ws.parseRequests.claim(request.jobId,10,180_102)!
      expect(ws.parseRequests.release(request.jobId,second.claimToken,180_103)).toBe(false)
      expect(ws.parseRequests.release(request.jobId,third.claimToken,180_103)).toBe(true)
      expect(ws.parseRequests.release(request.jobId,third.claimToken,180_103)).toBe(false)
      expect(ws.parseRequests.listReady(180_103)).toMatchObject([{
        jobId:request.jobId,status:'queued',stage:'queued',attempts:2,sourceSha256:input.sourceSha256,
        leaseUntil:null,claimToken:null,nextAttemptAt:0,
      }])
      expect(ws.parseRequests.listSettled(input)).toEqual([])
      const resumed=ws.parseRequests.claim(request.jobId,10,180_103)!
      expect(resumed.request.attempts).toBe(3)
      expect(ws.parseRequests.release(request.jobId,third.claimToken,180_104)).toBe(false)
      expect(ws.parseRequests.release(request.jobId,resumed.claimToken,180_113)).toBe(false)
      expect(ws.parseRequests.recoverExpired(180_113)).toBe(1)
      expect(ws.parseRequests.get(request.jobId)).toMatchObject({status:'failed',errorCode:'PARSE_LEASE_EXHAUSTED'})
    } finally {
      await ctx.fiber.dispose()
      rmSync(root,{recursive:true,force:true,maxRetries:5})
    }
  })
})
