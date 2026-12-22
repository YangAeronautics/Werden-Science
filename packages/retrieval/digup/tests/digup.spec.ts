import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context, FiberState } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import * as plugin from '../src/index.ts'
import { createDigupCommands } from '../src/commands.ts'
import { createModelDownloads } from '../src/download.ts'
import { createRetriever } from '../src/service.ts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

describe('optional DigUp retriever', () => {
  it('mounts without subprocess and returns usable R0 keyword hits until disposed', async () => {
    const dir = mkdtempSync(join(tmpdir(),'digup-no-model-'))
    vi.stubEnv('DIGUP_MODELS',dir)
    const ctx = new Context()
    const fiber = ctx.plugin(plugin)
    await fiber.await()
    vi.unstubAllEnvs()
    expect(fiber.state).toBe(FiberState.ACTIVE)
    const retriever = ctx.get('werdenRetriever')!
    expect(await retriever.status()).toMatchObject({tier:'R0',degraded:true,reason:expect.any(String)})
    expect(await retriever.search('迁移',[{id:'evidence-1',coverage:1},{id:'other',coverage:0}])).toMatchObject({mode:'keyword',hits:[{id:'evidence-1'}]})
    expect(await retriever.importLocalModels('relative')).toEqual({degraded:true,verified:false,reason:'DIGUP_LOCAL_INVALID'})
    await fiber.dispose()
    expect(ctx.get('werdenRetriever')).toBeUndefined()
    await expect(retriever.importLocalModels('relative')).rejects.toMatchObject({name:'AbortError'})
    await expect(retriever.status()).rejects.toMatchObject({name:'AbortError'})
    await ctx.fiber.dispose()
    rmSync(dir,{recursive:true,force:true})
  })

  it('forwards local model import without starting the CLI or scheduling embeddings', async () => {
    const run = vi.fn(), schedule = vi.fn()
    const manager = createModelDownloads('/unused',{fetch:vi.fn()})
    const result = {degraded:false,verified:true,reason:null,packages:[]} as const
    const importLocal = vi.spyOn(manager,'importLocalModels').mockResolvedValue({...result,packages:[]})
    const service = createRetriever(createDigupCommands(run),()=>undefined,schedule,manager)
    try {
      const controller = new AbortController()
      expect(await service.importLocalModels('/weights',controller.signal)).toEqual(result)
      expect(importLocal).toHaveBeenCalledWith('/weights',expect.any(AbortSignal))
      expect(run).not.toHaveBeenCalled()
      expect(schedule).not.toHaveBeenCalled()
      controller.abort()
      await expect(service.importLocalModels('/weights',controller.signal)).rejects.toBe(controller.signal.reason)
      expect(importLocal).toHaveBeenCalledTimes(1)
    } finally { service.dispose(); await manager.dispose() }
  })

  it('writes anchored segments, recalls a significant hit and rejects stale model fingerprints', async () => {
    const dir = mkdtempSync(join(tmpdir(),'digup-index-'))
    const source={sourceKind:'paper',sourceId:'paper',activeParseId:'p1',blobSha256:'abc'}
    const rows=Array.from({length:7},(_,i)=>({paperId:'paper',parseId:'p1',materialId:`m${i}`,anchorId:`a${i}`,blockId:`b${i}`,text:`evidence-${i}`}))
    const ws={pathFor:()=>dir,materialIngest:{getSource:()=>source},evidence:{materialsForParse:()=>rows},materialGallery:{get:()=>undefined},textLibrary:{listSentencesForPaper:()=>[],listForRetrieval:()=>[]},experimentLibrary:{listForRetrieval:()=>[]}} as unknown as WerdenWorkspaceService
    let revision='0000001'
    const commands=createDigupCommands(async(args,stdin)=>{
      const hello=JSON.stringify({ready:true,info:{model:'fixture',revision,runtime:'fixture',dtype:'float',dim:768,text_only:args.includes('--text-only')}})
      if (!stdin) return hello
      const {inputs}=JSON.parse(stdin) as {inputs:string[]}
      const bytes=Buffer.alloc(inputs.length*768*4)
      inputs.forEach((text,i)=>bytes.writeFloatLE(1,4*(768*i+(/evidence-0|query:/.test(text)?0:1))))
      return hello+'\n'+JSON.stringify({id:1,ok:true,count:inputs.length,dim:768,errors:inputs.map(()=>null),vectors:bytes.toString('base64')})
    })
    const service=createRetriever(commands,()=>ws,vi.fn())
    try {
      expect(await service.indexSource('paper')).toMatchObject({indexed:7,degraded:false})
      const candidates=rows.map(row=>({id:row.materialId,coverage:0}))
      expect(await service.search('probe',candidates)).toMatchObject({tier:'R1',degraded:false,hits:[{id:'m0',anchorId:'a0'}]})
      expect(await service.status()).toMatchObject({indexedTexts:7,indexedFigures:0})
      expect(await service.search('probe',[candidates[0]!])).toMatchObject({tier:'R1',hits:[{id:'m0',anchorId:'a0'}]})
      const embed = commands.embed.bind(commands)
      const spy = vi.spyOn(commands,'embed').mockImplementation((op, inputs, signal, role, tier) => tier === 'R2'
        ? Promise.resolve({degraded:true, reason:'图文模型未安装', fingerprint:null, vectors:[]})
        : embed(op,inputs,signal,role,'R2'))
      try {
        expect(await service.search('probe',candidates,undefined,'R2')).toMatchObject({tier:'R1',degraded:true,reason:expect.stringContaining('图文模型未安装')})
        expect(await service.search('probe',candidates,undefined,'R1')).toMatchObject({tier:'R1',degraded:false,reason:null})
      } finally { spy.mockRestore() }
      source.activeParseId = 'p2'
      expect(await service.status()).toMatchObject({indexedTexts:0,indexedFigures:0})
      expect(await service.search('probe',candidates)).toMatchObject({tier:'R0',hits:[]})
      source.activeParseId = 'p1'
      revision='0000002'
      expect(await service.search('probe',candidates)).toMatchObject({tier:'R0',degraded:true,hits:[]})
    } finally { service.dispose(); rmSync(dir,{recursive:true,force:true}) }
  })
  it('requeues previously ready material after media install, but not after a text retry or failed install', async () => {
    const commands = createDigupCommands(async () => '{"event":"done","folder":"/models"}')
    const schedule = vi.fn()
    const service = createRetriever(commands,()=>undefined,schedule)
    try {
      expect((await service.download({source:'official',package:'media'})).degraded).toBe(false)
      expect((await service.download({source:'official',package:'text'})).degraded).toBe(false)
      expect((await service.download({source:'mirror',package:'media'})).degraded).toBe(true)
      expect(schedule.mock.calls).toEqual([[true],[false]])
    } finally { service.dispose() }
  })

  it('retrieves the distilled draft distinctly and never returns a stale support anchor', async () => {
    const insight = {insightId:'i1',revision:1,status:'draft',doc:{statement:'phase stability signature',scope:'materials',searchHooks:{keywords:[],subClaims:[]}}}
    let activeParseId = 'actual-parse'
    const ws = {
      knowledge:{getInsight:(id:string)=>id==='i1' ? insight : null, listEvidence:()=>[
        {stance:'support',sourceKind:'paper',paperId:'p1',anchorId:'wrong',excerpt:'fabricated'},
        {stance:'support',sourceKind:'paper',paperId:'p1',anchorId:'a1',excerpt:'Original support only'},
      ]},
      evidence:{anchor:()=>({paperId:'p1',parseId:'actual-parse',text:'Original support only; never the distilled statement.'})},
      materialIngest:{getSource:()=>({activeParseId})},
    } as unknown as WerdenWorkspaceService
    const run = vi.fn(async (_args:readonly string[], stdin?:string) => {
      const input = (JSON.parse(stdin!) as {inputs:string[]}).inputs[0]!
      const bytes = Buffer.alloc(768*4)
      bytes.writeFloatLE(1,/phase stability|stabilized states/.test(input)?0:4)
      return JSON.stringify({ready:true,info:{model:'fixture',revision:'revision',runtime:'fixture',dtype:'float',dim:768,text_only:true}})
        + '\n' + JSON.stringify({id:1,ok:true,count:1,dim:768,errors:[null],vectors:bytes.toString('base64')})
    })
    const service = createRetriever(createDigupCommands(run),()=>ws,vi.fn())
    try {
      expect(await service.searchInsights('stabilized states',['i1','foreign'])).toMatchObject({tier:'R1',degraded:false,
        hits:[{kind:'insight',insightId:'i1',status:'draft',anchorId:'a1'}]})
      activeParseId = 'changed-parse'
      expect(await service.searchInsights('stabilized states',['i1'])).toMatchObject({hits:[{insightId:'i1',anchorId:null}]})
      expect(run).toHaveBeenCalledTimes(3) // second query reuses only the document vector
      insight.status = 'archived'
      expect(await service.searchInsights('stabilized states',['i1'])).toMatchObject({hits:[]})
    } finally { service.dispose() }
    await expect(service.searchInsights('test',['i1'])).rejects.toMatchObject({name:'AbortError'})
  })
})
