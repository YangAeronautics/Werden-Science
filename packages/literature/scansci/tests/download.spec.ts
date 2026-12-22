import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { describe,it,expect,vi } from 'vitest'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as workspace from '@werden-science/dsh-workspace'
import { hash } from '@werden-science/dsh-literature'
import { createDownloader,defaults,safeInput } from '../src/download.ts'
import * as plugin from '../src/index.ts'
import * as workerApi from '../src/worker.ts'
import { InstitutionSessionManager } from '../src/session-manager.ts'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { WorkerRequest,WorkerSuccess } from '../src/worker.ts'
const signal=new AbortController().signal
const doi='10.1371/journal.pone.1234567'
async function host() {
  const root=await mkdtemp(join(tmpdir(),'scansci-')),ctx=new Context()
  const wf=ctx.plugin(workspace,{dataRoot:root});await wf.await();const ws=ctx.werdenWorkspace
  ws.upsertTopic({id:'topic',slug:'topic',title:'Test',phase:'surveying',updatedAt:0})
  ws.bindSession({sessionId:'s',topicId:'topic',presetId:'werden-literature',title:'s'})
  const paper=ws.paperCatalog.import({source:'crossref',sourceId:doi,title:'A paper',authors:[],doi,arxiv:null,pmid:null,url:`https://doi.org/${doi}`,year:null},'topic')
  const config={pythonCommand:'python',timeoutMs:30000,importDirectory:root,institutionMethod:'carsi' as const,institutionEntry:'',allowInteractive:false}
  return {ctx,ws,paper,root,config,close:async()=>{await wf.dispose();await rm(root,{recursive:true,force:true})}}
}
function makeWorker() {return vi.fn(async(req:WorkerRequest):Promise<WorkerSuccess>=>{
  const pdf=Buffer.from('%PDF-1.4\ncontrolled fixture\n%%EOF'),citation=Buffer.from('@article{a}')
  if(req.action==='enrich') expect(hash(await readFile(join(req.stageDir,'paper.pdf')))).toEqual(req.existingSha256)
  else await writeFile(join(req.stageDir,'paper.pdf'),pdf);await writeFile(join(req.stageDir,'citation.bib'),citation)
  return {version:1,ok:true,source:req.action==='enrich'?'library':'plos',file:'paper.pdf',metadata:{doi},sha256:hash(pdf),bytes:pdf.length,artifacts:req.citations?[{file:'citation.bib',kind:'citation',sha256:hash(citation),bytes:citation.length}]:[],warnings:req.attachments?['ATTACHMENTS_UNAVAILABLE']:[]}
})}
describe('scoped acquisition and immutable publication',{timeout:45000},()=>{
  it('publishes verified staged bytes, resolves a DOI cache hit offline, and backfills supplements',async()=>{
    const h=await host(),worker=makeWorker(),run=createDownloader(h.ctx,h.config,worker)
    try {
      const a=await run(h.paper.paperId,defaults,'topic',signal);expect(a).toMatchObject({source:'plos',degraded:false}); expect(a.bytes).toBeGreaterThan(0);expect(h.ws.materialIngest.getSource(h.paper.paperId)?.blobSha256).toBe(a.sha256)
      expect(await run(`https://journals.plos.org/plosone/article?id=${doi}`,defaults,'topic',signal)).toMatchObject({source:'library',sha256:a.sha256})
      expect(worker).toHaveBeenCalledTimes(1)
      const b=await run(doi,{...defaults,citations:true,attachments:true},'topic',signal)
      expect(b).toMatchObject({degraded:true,reason:expect.stringContaining('ATTACHMENTS_UNAVAILABLE'),paperId:a.paperId,bytes:a.bytes})
      expect(await readFile(join(h.root,b.artifacts[0]!),'utf8')).toBe('@article{a}')
      expect(await readdir(join(h.ws.pathFor('runLogsRoot'),'scansci','staging'))).toEqual([])
    } finally { await h.close() }
  })
  it('repairs missing ingest records from the verified cached PDF without downloading again', async () => {
    const h = await host()
    const worker = makeWorker()
    const run = createDownloader(h.ctx, h.config, worker)
    try {
      vi.spyOn(h.ws.materialIngest, 'enqueue').mockImplementationOnce(() => { throw new Error('queue unavailable') })
      expect(await run(h.paper.paperId, defaults, 'topic', signal)).toMatchObject({ degraded: true })
      const recovered = await run(h.paper.paperId, defaults, 'topic', signal)
      expect(recovered.source).toBe('library')
      expect(h.ws.materialIngest.getSource(h.paper.paperId)?.blobSha256).toBe(recovered.sha256)
      expect(worker).toHaveBeenCalledTimes(1)
    } finally { await h.close() }
  })
  it('refuses mismatched bytes, refuses unsafe inputs, preserves abort reason',async()=>{
    const h=await host(),good=makeWorker(),worker=vi.fn(async(r:WorkerRequest)=>({...await good(r),sha256:'a'.repeat(64)})),run=createDownloader(h.ctx,h.config,worker)
    try {
      expect(await run(doi,defaults,'topic',signal)).toMatchObject({bytes:0,degraded:true,reason:'INVALID_WORKER_PDF'})
      await expect(run(h.paper.paperId,defaults,'topic',signal,'../paper.pdf')).rejects.toMatchObject({code:'INVALID_IMPORT_FILE'})
      expect(()=>safeInput('https://journals.plos.org/plosone/article?id='+doi+'&token=secret')).toThrow()
      const abort=new DOMException('test','AbortError');await expect(run(doi,defaults,'topic',AbortSignal.abort(abort))).rejects.toBe(abort)
    } finally {await h.close()}
  })
  it('publishes an institution-confirmed PDF without inventing DOI metadata',async()=>{
    const h=await host(),good=makeWorker()
    const run=createDownloader(h.ctx,h.config,good,async req=>{
      const r=await good({version:1,stageDir:req.stageDir,query:req.query,...defaults}); return {...r,metadata:{},source:`institutional-${req.platform}`,warnings:['INSTITUTIONAL_USER_CONFIRMED']}
    })
    try {const d=await run(h.paper.paperId,defaults,'topic',signal,undefined,{platform:'cnki'});expect(d).toMatchObject({degraded:false,source:'institutional-cnki',paperId:h.paper.paperId});expect(hash(await readFile(join(h.ws.pathFor('librarySourcePapers'),h.paper.paperId,'source.pdf')))).toBe(d.sha256)} finally {await h.close()}
  })
  it('reuses the saved institution for DOI, batch and fulltext without opening an interactive browser', async () => {
    const h = await host()
    let tools: ToolDefinition[] = []
    h.ctx.provide('werdenAgents', { registerSpecialistDomain: (d: { tools: ToolDefinition[] }) => {
      tools = d.tools
      return () => { tools = [] }
    } } as never)
    const publicFetch = vi.spyOn(workerApi, 'runWorker').mockRejectedValue(new HarnessError('denied', 'ACCESS_DENIED'))
    const publisher = vi.spyOn(workerApi, 'runInstitutionalWorker').mockRejectedValue(new HarnessError('publisher login', 'LOGIN_REQUIRED'))
    const status = vi.spyOn(InstitutionSessionManager.prototype, 'getStatus').mockResolvedValue({
      degraded: false, session: { authenticated: true, loginState: 'authenticated', method: 'carsi' },
    } as never)
    const fiber = h.ctx.plugin(plugin, { ...h.config, allowInteractive: true })
    try {
      await fiber.await()
      const exec = { agent: { id: 's' }, signal } as Parameters<typeof tools[number]['execute']>[1]
      const tool = tools[0]!
      await expect(tool.execute({ action: 'download', query: doi }, exec)).resolves.toMatchObject({ reason: 'LOGIN_REQUIRED' })
      await expect(h.ctx.get('werdenScansci')!.fetchFulltext(h.paper.paperId, signal)).resolves.toMatchObject({ reason: 'LOGIN_REQUIRED' })
      const batch = await tool.execute({ action: 'batch', queries: [doi] }, exec) as { jobId: string }
      // The batch runner resolves the interactive Python worker on demand; without Playwright
      // installed, auto-discovery can spend ~3.5s probing candidates before the item settles.
      await vi.waitFor(async () => {
        expect(await tool.execute({ action: 'status', jobId: batch.jobId }, exec)).toMatchObject({ items: [{ reason: 'LOGIN_REQUIRED' }] })
      }, { timeout: 15_000 })
      expect(publicFetch).toHaveBeenCalledTimes(3)
      expect(publisher).toHaveBeenCalledTimes(3)
      expect(publisher.mock.calls.every(([req]) => req.background && req.platform === 'carsi' && req.query === doi)).toBe(true)
      status.mockResolvedValue({ degraded: false, session: { authenticated: false } } as never)
      await expect(tool.execute({ action: 'download', query: doi }, exec)).resolves.toMatchObject({ reason: 'LOGIN_REQUIRED' })
      expect(publisher).toHaveBeenCalledTimes(3)
    } finally {
      await fiber.dispose()
      vi.restoreAllMocks()
      await h.close()
    }
  })
  it('registers exactly one specialist tool, validates the binding, and removes both service and domain on unload',async()=>{
    const h=await host();let tools:ToolDefinition[]=[]
    h.ctx.provide('werdenAgents',{registerSpecialistDomain:(d:{tools:ToolDefinition[]})=>{tools=d.tools;return()=>{tools=[]}}} as never)
    try {
      const fiber=h.ctx.plugin(plugin,h.config);await fiber.await();expect(tools.map(t=>t.name)).toEqual(['werden_paper_download'])
      const tool=tools[0]!,exec=(id:string)=>({agent:{id},signal}) as Parameters<typeof tool.execute>[1]
      await expect(tool.execute({action:'channels'},exec('foreign'))).rejects.toThrow()
      await expect(tool.execute({action:'channels'},exec('s'))).resolves.toMatchObject({
        status:'configured', channels:expect.arrayContaining([expect.stringContaining('尚未确认学校身份')]),
      })
      await expect(tool.execute({action:'schools'},exec('s'))).resolves.toMatchObject({total:140,nextOffset:25})
      const schoolsRes=await tool.execute({action:'schools'},exec('s'))
      const schoolsRendered=tool.output.render({action:'schools'},schoolsRes as never) as Array<{type:string;text:string}>
      expect(schoolsRendered[0]!.text).toContain('... (+15 更多)')
      await expect(tool.execute({action:'schools',schoolQuery:'清华大学'},exec('s'))).resolves.toMatchObject({schools:[{schoolId:'清华大学',entryUrl:'https://webvpn.tsinghua.edu.cn/'}]})
      await expect(tool.execute({action:'login',schoolId:'https://evil.invalid'},exec('s'))).rejects.toThrow('UNKNOWN_SCHOOL')
      await expect(tool.execute({action:'login',schoolId:'清华大学'},exec('s'))).resolves.toMatchObject({status:'action_required',routes:[{platform:'webvpn',url:'https://webvpn.tsinghua.edu.cn/'}]})
      expect(h.config.institutionEntry).toBe('')
      await writeFile(join(h.root,'authorized.pdf'),'%PDF-1.4\nmanual\n%%EOF');const pdf=await tool.execute({action:'download',paperId:h.paper.paperId,filename:'authorized.pdf'},exec('s'))
      expect(pdf).toMatchObject({status:'available',downloads:[{source:'manual',degraded:false}]})
      const service = h.ctx.get('werdenScansci')!
      const missing = await service.queueFulltext!(['missing-paper'], 'topic', signal)
      await vi.waitFor(async () => {
        expect(await tool.execute({action:'status', jobId:missing.jobId}, exec('s'))).toMatchObject({
          status:'failed', items:[{reason:'PAPER_NOT_FOUND'}],
        })
      })
      const { jobId } = await service.queueFulltext!([h.paper.paperId], 'topic', signal)
      await vi.waitFor(async () => {
        expect(await tool.execute({action:'status', jobId}, exec('s'))).toMatchObject({status:'completed', completed:1})
      })
      await expect(tool.execute({action:'resume', jobId}, exec('s'))).resolves.toMatchObject({jobId, completed:1})
      await expect(tool.execute({action:'cancel', jobId}, exec('s'))).resolves.toMatchObject({jobId, completed:1})
      expect((await h.ctx.get('werdenScansci')!.fetchFulltext(h.paper.paperId,signal)).bytes).toBeGreaterThan(0)
      await fiber.dispose();expect(tools).toEqual([]);expect(h.ctx.get('werdenScansci')).toBeUndefined()
      await expect(tool.execute({action:'channels'},exec('s'))).rejects.toMatchObject({name:'AbortError'})
    } finally {await h.close()}
  })
})
