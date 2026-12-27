import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import * as workspace from '@werden-science/dsh-workspace'
import { ParseJobQueue, parseSourceStamp } from '../../../literature/core/src/parse-job-queue.ts'
import { buildSessionSnapshot, serveSessionStream } from '../src/stream.ts'

it('shows a real parse settlement on the connected owning thread and restores it exactly once on reconnect', async () => {
  const ctx=new Context(), root=mkdtempSync(join(tmpdir(),'werden-parse-notice-'))
  const controls:AbortController[]=[]
  await ctx.plugin(workspace,{dataRoot:root}).await()
  const ws=ctx.werdenWorkspace
  for(const topicId of ['topic-a','topic-b'])ws.upsertTopic({id:topicId,slug:topicId,title:topicId,phase:'surveying',updatedAt:0})
  for(const [sessionId,topicId] of [['origin','topic-a'],['peer','topic-a'],['other','topic-b']] as const)
    ws.bindSession({sessionId,topicId,presetId:'werden-literature',title:sessionId})
  type HostRecord = {event:{seq:number;type:string;data:{message:{role:string;content:{type:string;text:string}[]};source:{kind:string;form?:string;summary?:string}}}}
  const record:HostRecord={event:{seq:5,type:'user/message',data:{message:{role:'user',content:[{type:'text',text:'请解析论文'}]},source:{kind:'user'}}}}
  let records=[record]
  let older:HostRecord[]=[]
  const host={state:async()=>({running:false}),events:async(req:{beforeSeq?:number})=>({records:req.beforeSeq===undefined?records:older,hasMore:req.beforeSeq===undefined})}
  const subscribeWorkspace=(cb:()=>void)=>ctx.on('werden-science/event',cb)
  const server=createServer((req,res)=>{
    const url=new URL(req.url!,'http://localhost'),sessionId=url.pathname.slice(1)
    const cancel=new AbortController(),after=url.searchParams.get('after')
    res.once('close',()=>cancel.abort())
    void serveSessionStream({res,sessionId,signal:cancel.signal,ws,host,subscribeWorkspace,...(after===null?{}:{afterSeq:Number(after)})})
  })
  await listenFetchSafeServer(server)
  const queue=new ParseJobQueue(ctx,ws,{})
  async function connect(id:string, after?:number) {
    const ctl=new AbortController(); controls.push(ctl)
    const signal=AbortSignal.any([ctl.signal,AbortSignal.timeout(12_000)])
    const response=await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${id}${after===undefined?'':`?after=${after}`}`,{signal})
    const reader=response.body!.getReader(),decoder=new TextDecoder()
    let buffered=''
    return {
      close:()=>ctl.abort(),
      async next() {
        for (;;) {
          const end=buffered.indexOf('\n\n')
          if(end>=0){
            const frame=buffered.slice(0,end); buffered=buffered.slice(end+2)
            const data=frame.split('\n').find(line=>line.startsWith('data: '))
            if(data)return {event:frame.match(/^event: (.+)$/m)?.[1],data:JSON.parse(data.slice(6))}
          } else {
            const read=await reader.read()
            if(read.done)throw new Error('Session stream closed before expected frame')
            buffered+=decoder.decode(read.value,{stream:true})
          }
        }
      },
    }
  }
  try {
    const origin=await connect('origin'), peer=await connect('peer'), other=await connect('other')
    const initial=await origin.next(); await peer.next(); await other.next()
    expect(initial.data).toMatchObject({beforeSeq:5,hasMore:true,running:false})
    expect(initial.data.messages).toHaveLength(1)
    const paper=ws.paperCatalog.import({source:'crossref',sourceId:'notice-pdf',title:'fixture',authors:[],doi:null,pmid:null,arxiv:null,url:'',year:null},'topic-a')
    const dir=join(ws.pathFor('librarySourcePapers'),paper.paperId)
    const stream='BT /F1 12 Tf 30 90 Td (Fixture evidence) Tj ET'
    const objects=[
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 150] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    ]
    let pdf='%PDF-1.4\n'
    const offsets=objects.map((object,i)=>{const offset=pdf.length;pdf+=`${i+1} 0 obj\n${object}\nendobj\n`;return offset})
    const xref=pdf.length
    pdf+=`xref\n0 6\n0000000000 65535 f \n${offsets.map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
    mkdirSync(dir,{recursive:true});writeFileSync(join(dir,'source.pdf'),pdf)
    const {request}=queue.enqueue({sourceId:paper.paperId,sourceStamp:await parseSourceStamp(dir),sessionId:'origin',topicId:'topic-a'})
    const noticeId=`parse-notice:${request.jobId}`
    const update=await origin.next()
    expect(update.event).toBe('update')
    expect(update.data.messages).toEqual([...initial.data.messages,expect.objectContaining({id:noticeId,role:'tool',text:'',parts:[expect.objectContaining({type:'context-injection',form:'notice',summary:'论文解析完成（降级）',details:expect.arrayContaining(['原因：MINERU_NOT_CONFIGURED',`解析版本：${request.jobId}`])})]})])
    expect(update.data).toMatchObject({beforeSeq:5,hasMore:true,running:false})
    expect(update.data.messages.at(-1).parts[0].waking).toBeUndefined()
    const event=ws.eventsSince(initial.data.cursor).find(e=>e.type==='parse-request-settled')!
    expect(event.payload).toEqual({jobId:request.jobId,sessionId:'origin',topicId:'topic-a',status:'degraded'})
    // A duplicate wake signal cannot duplicate the durable row. A forged cross-topic event is ignored.
    ws.appendEvent('parse-request-settled',event.payload)
    expect((await origin.next()).data.messages.filter((m:{id:string})=>m.id===noticeId)).toHaveLength(1)
    ws.appendEvent('parse-request-settled',{...event.payload,sessionId:'other'})
    for(const sessionId of ['peer','other'])ws.appendEvent('session-delta',{sessionId,attemptId:'test',text:'barrier'})
    expect((await peer.next()).event).toBe('delta')
    expect((await other.next()).event).toBe('delta')
    origin.close()
    const reconnect=await connect('origin',update.data.cursor)
    const restored=await reconnect.next()
    expect(restored.event).toBe('snapshot')
    expect(restored.data.messages.filter((m:{id:string})=>m.id===noticeId)).toHaveLength(1)
    for (const sessionId of ['origin','peer','other']) {
      const options={host,ws,sessionId,binding:ws.getBinding(sessionId)!,cursor:ws.latestEventSeq(),signal:AbortSignal.timeout(3000)}
      const snap=await buildSessionSnapshot({...options,...(sessionId==='origin'?{beforeSeq:5}:{})})
      expect(snap.messages.some(m=>m.id===noticeId)).toBe(false)
      if(sessionId==='origin')expect(snap).toMatchObject({beforeSeq:null,hasMore:false})
    }
    await vi.waitFor(()=>expect(ws.parseRequests.get(request.jobId)?.status).toBe('degraded'))
    const nativeJobId='werden-paper-parse-a123456789abcdef'
    const native=(seq:number,kind:string,hostId=nativeJobId,jobId=request.jobId,status='completed, degraded'):HostRecord=>({event:{seq,type:'user/message',data:{
      source:{kind,form:'notice',summary:'Native background completion'},message:{role:'user',content:[{type:'text',text:`background job ${hostId} (werden-paper-parse: Paper parse ${jobId}) finished [status: ${status}]. No new output.`}]},
    }}})
    const snapshot=(sessionId='origin',beforeSeq?:number)=>buildSessionSnapshot({host,ws,sessionId,binding:ws.getBinding(sessionId)!,
      cursor:ws.latestEventSeq(),signal:AbortSignal.timeout(3000),...(beforeSeq===undefined?{}:{beforeSeq})})
    records=[record,native(6,'user'),native(7,'tool-jobs','bash-a123456789abcdef'),native(8,'tool-jobs',nativeJobId,request.jobId.slice(0,-1))]
    expect((await snapshot()).messages.filter(m=>m.parseNotice)).toMatchObject([{id:noticeId,parseNotice:{jobId:request.jobId}}])
    const valid=native(9,'tool-jobs')
    records=[...records,valid]
    ws.appendEvent('session-message',{sessionId:'origin',hostSeq:9,eventType:'user/message'})
    const nativeUpdate=await reconnect.next()
    expect(nativeUpdate.data.messages.filter((m:{parseNotice?:unknown})=>m.parseNotice)).toMatchObject([{id:'9',parseNotice:{jobId:request.jobId,nativeJobId}}])
    expect((await snapshot()).messages.filter(m=>m.parseNotice)).toMatchObject([{id:'9',parseNotice:{jobId:request.jobId,nativeJobId}}])
    for(const peerId of ['peer','other'])expect((await snapshot(peerId)).messages.filter(m=>m.parseNotice)).toEqual([])
    reconnect.close()
    const nativeReconnect=await connect('origin',nativeUpdate.data.cursor)
    expect((await nativeReconnect.next()).data.messages.filter((m:{parseNotice?:unknown})=>m.parseNotice)).toMatchObject([{id:'9',parseNotice:{jobId:request.jobId,nativeJobId}}])
    older=[valid]; records=[record]
    expect((await snapshot('origin',10)).messages.filter(m=>m.parseNotice)).toMatchObject([{id:'9',parseNotice:{jobId:request.jobId,nativeJobId}}])
    expect((await snapshot()).messages.filter(m=>m.parseNotice)).toMatchObject([{id:noticeId}])
    const failed=ws.parseRequests.create({sourceId:'failed-paper',sourceSha256:'f'.repeat(64),sessionId:'origin',topicId:'topic-a',optionsSnapshot:{}}).request
    const claim=ws.parseRequests.claim(failed.jobId)!
    ws.parseRequests.finish(failed.jobId,claim.claimToken,{status:'failed',stage:'failed',reason:'PAPER_PARSE_FAILED'})
    records=[record,native(12,'tool-jobs',nativeJobId,failed.jobId,'completed')]
    expect((await snapshot()).messages.find(m=>m.parseNotice?.jobId===failed.jobId)?.id).toBe(`parse-notice:${failed.jobId}`)
    records=[record,native(12,'tool-jobs',nativeJobId,failed.jobId,'failed, failed')]
    expect((await snapshot()).messages.find(m=>m.parseNotice?.jobId===failed.jobId)?.parseNotice).toEqual({jobId:failed.jobId,nativeJobId})
    records=[record]
    const third=ws.parseRequests.create({sourceId:'third',sourceSha256:'a'.repeat(64),sessionId:'origin',topicId:'topic-a',optionsSnapshot:{}}).request
    const lease=ws.parseRequests.claim(third.jobId)!
    ws.parseRequests.finish(third.jobId,lease.claimToken,{status:'failed',stage:'failed',reason:'SOURCE_CHANGED'})
    const history=(await snapshot()).messages.filter(row=>row.id.startsWith('parse-'))
    expect(history).toHaveLength(1)
    expect(history[0].parts).toMatchObject([{summary:expect.stringContaining('降级 1，失败 2'),details:expect.arrayContaining([expect.stringContaining('源文件标识变化')])}])
    expect((await snapshot('peer')).messages.some(row=>row.id.startsWith('parse-'))).toBe(false)
  } finally {
    for(const ctl of controls)ctl.abort()
    server.closeAllConnections()
    await new Promise<void>(resolve=>server.close(()=>resolve()))
    await queue.dispose();await ctx.fiber.dispose()
    rmSync(root,{recursive:true,force:true,maxRetries:5})
  }
},20000)
