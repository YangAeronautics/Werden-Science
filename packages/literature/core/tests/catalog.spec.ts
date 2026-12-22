import { describe, expect, it } from 'vitest'
import { mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { catalogTools } from '../src/catalog-tools.ts'
import { importPaper } from '../src/catalog.ts'
import { lookupIdentifier,searchSources,sourceNames,type Candidate } from '../src/sources.ts'
import { identity,normalizeArxiv,normalizeDoi,normalizePmid } from '../src/catalog.ts'
const sample:Candidate={source:'crossref',sourceId:'id1',title:'An Example',authors:['Ada Chen'],year:2025,doi:'10.1234/ABC',arxiv:null,pmid:null,url:'https://doi.org/10.1234/abc'}
const fixtures:Record<string,unknown>={
  'api.openalex.org':{results:[{id:'W1',display_name:'An Example',doi:sample.doi,publication_year:2025,authorships:[{author:{display_name:'Ada Chen'}}]}]},
  'api.crossref.org':{message:{items:[{DOI:sample.doi,title:[sample.title],published:{'date-parts':[[2025]]},author:[{given:'Ada',family:'Chen'}]}]}},
  'export.arxiv.org':'<feed><entry><id>http://arxiv.org/abs/2501.12345v2</id><title>An Example</title><author><name>Ada Chen</name></author><published>2025-01-01</published></entry></feed>',
  'esearch.fcgi':{esearchresult:{idlist:['1234']}},'esummary.fcgi':{result:{'1234':{title:sample.title,authors:[{name:'Ada Chen'}],pubdate:'2025 Jan'}}},
  'dblp.org':{result:{hits:{hit:[{info:{key:'conf/sample',title:sample.title,authors:{author:{text:'Ada Chen'}},year:'2025'}}]}}},
}
function network(failure?:string):typeof fetch {return async input=>{
  const url=new URL(String(input)),key=url.host.startsWith('eutils.')?url.pathname.split('/').pop()!:url.host
  if(key===failure)return new Response(null,{status:429})
  const value=fixtures[key]; if(!value)throw new Error('Unexpected endpoint')
  return new Response(typeof value==='string'?value:JSON.stringify(value))
}}
describe('federated search',()=>{
  it('decodes all five real wire formats using only injected fetch',async()=>{
    const result=await searchSources('A & B',new AbortController().signal,{fetch:network()})
    expect(result.degraded).toBe(false);expect(result.papers.map(p=>p.source)).toEqual(sourceNames)
    for(const p of result.papers)expect(p).toMatchObject({title:sample.title,authors:sample.authors,year:2025})
  })
  it.each(['api.openalex.org','api.crossref.org','export.arxiv.org','esummary.fcgi','dblp.org'])('isolates a failed %s from the other sources',async host=>{
    const result=await searchSources('q',new AbortController().signal,{fetch:network(host)})
    expect(result.sources.filter(s=>s.degraded)).toHaveLength(1); expect(result.reason).toContain('429'); expect(result.papers).toHaveLength(4)
  })
  it.each([['doi:10.1234/ABC','api.crossref.org'],['arXiv:2501.12345v1','export.arxiv.org'],['PMID:1234','eutils.ncbi.nlm.nih.gov']])('resolves %s by exact single-source lookup',async(id,host)=>{
    const requested:URL[]=[];const result=await lookupIdentifier(id,new AbortController().signal,{fetch:async(input,init)=>{const url=new URL(String(input));requested.push(url);return url.host==='api.crossref.org'?Response.json({message:{DOI:sample.doi,title:[sample.title]}}):network()(input,init)}})
    expect(result.paper?.title).toBe(sample.title);expect(requested.map(u=>u.host)).toEqual([host]);expect(requested[0]!.searchParams.has('search_query')).toBe(false)
  })
  it('rejects a mismatched identifier without silently importing the top result',async()=>{
    const result=await lookupIdentifier('10.1234/other',new AbortController().signal,{fetch:async()=>Response.json({message:{DOI:sample.doi,title:[sample.title]}})})
    expect(result.paper).toBeNull();expect(result.reason).toContain('未返回匹配')
  })
  it('does not turn cancellation into degradation',async()=>{
    const controller=new AbortController(), reason=new DOMException('stop','AbortError')
    await expect(searchSources('q',controller.signal,{fetch:async()=>{controller.abort(reason);throw reason}})).rejects.toBe(reason)
  })
})
describe('bibliographic identity',()=>{
  it('normalizes qualified identifiers without guessing malformed identifiers',()=>{
    expect(normalizeDoi(' HTTPS://DX.DOI.ORG/10.1234/XyZ ')).toBe('10.1234/xyz');expect(normalizeDoi('10.x/y')).toBeNull()
    expect(normalizeArxiv('https://arxiv.org/pdf/hep-th/9901001v3.pdf')).toBe('hep-th/9901001');expect(normalizeArxiv('arXiv:2501.12345v3')).toBe('2501.12345')
    expect(normalizePmid('https://pubmed.ncbi.nlm.nih.gov/1234/')).toBe('1234');expect(normalizePmid('1foo')).toBeNull()
    expect(identity({...sample,authors:[]}).weak).toBeNull();expect(identity({...sample,year:null}).weak).toBeNull()
  })
})

describe('shared catalog',()=>{
  it('restores facts after closing the writer, deduplicates DOI across topics, and filters trigrams',async()=>{
    const root=mkdtempSync(join(tmpdir(),'werden-catalog-')),ctx=new Context(), next=new Context()
    try {
      await ctx.plugin(workspace,{dataRoot:root}).await(); const w=ctx.werdenWorkspace
      for(const id of ['a','b'])w.upsertTopic({id,slug:id,title:id,phase:'surveying',updatedAt:1})
      const add=(p:Candidate,topic='a')=>importPaper(w,p,topic,new AbortController().signal)
      const first=add(sample);expect(first.degraded).toBe(false)
      const second=add({...sample,source:'openalex',sourceId:'W99',doi:'https://doi.org/10.1234/abc'},'b')
      expect(second.paper.paperId).toBe(first.paper.paperId)
      expect(JSON.parse(readFileSync(join(root,second.path),'utf8'))).toMatchObject({topicIds:['a','b']})
      const third=add({...sample,sourceId:'other',doi:'10.9999/other'});expect(third.paper.paperId).not.toBe(first.paper.paperId)
      expect(()=>add({...sample,doi:'10.9999/other'})).toThrow();expect(w.paperCatalog.search('xam','b')).toHaveLength(1)
      expect(w.paperCatalog.search('an','a')).toHaveLength(2)
      await ctx.fiber.dispose();await next.plugin(workspace,{dataRoot:root}).await();expect(next.werdenWorkspace.paperCatalog.search('xam',null)).toHaveLength(2)
    }finally{await ctx.fiber.dispose();await next.fiber.dispose();rmSync(root,{recursive:true,force:true})}
  })
  it('runs search, identifier import, deduplicated candidate import and bound library search',async()=>{
    const root=mkdtempSync(join(tmpdir(),'werden-roundtrip-')),ctx=new Context()
    try {
      await ctx.plugin(workspace,{dataRoot:root}).await();const w=ctx.werdenWorkspace
      w.upsertTopic({id:'a',slug:'alpha',title:'A',phase:'surveying',updatedAt:0})
      w.bindSession({sessionId:'session',topicId:'a',presetId:'werden-literature',title:'A'})
      const tools=catalogTools(w,{fetch:network()}),exec={agent:{id:'session'},signal:new AbortController().signal} as Parameters<typeof tools[number]['execute']>[1]
      const search=await tools[0]!.execute({query:'Example'},exec) as {papers:Candidate[]};expect(search.papers).toHaveLength(5)
      const imported=await tools[1]!.execute({identifier:'PMID:1234'},exec) as {paper:{paperId:string};degraded:boolean};expect(imported.degraded).toBe(false)
      expect(validateJsonSchemaValue(tools[1]!.output.schema, imported)).toEqual([])
      expect(imported.paper).toMatchObject({ domains: [], publicationKind: 'unknown', publishedPrecision: 'unknown', migrationStatus: 'legacy_pending' })
      const metadata = {
        domains: ['physics'], domainsLocked: true, publicationKind: 'preprint', publishedPrecision: 'month',
        migrationStatus: 'v3_ready', venueAbbr: 'EX', venueFull: 'Example', publishedYm: '2025-02',
        volumeYm: '2025-03', preprintYm: '2025-01',
      } as const
      w.paperCatalog.updateMetadataExt(imported.paper.paperId, metadata)
      const paper=search.papers.find(p=>p.pmid==='1234')
      const repeated = await tools[1]!.execute({paper},exec)
      expect(validateJsonSchemaValue(tools[1]!.output.schema, repeated)).toEqual([])
      expect(repeated).toMatchObject({paper:{paperId:imported.paper.paperId, ...metadata}})
      const empty = await tools[2]!.execute({query:'no-such-title'},exec)
      expect(empty).toMatchObject({ papers: [] })
      expect(validateJsonSchemaValue(tools[2]!.output.schema, empty)).toEqual([])
      const library = await tools[2]!.execute({query:'xamp'},exec)
      expect(library).toMatchObject({papers:[{paperId:imported.paper.paperId, ...metadata}],degraded:false})
      expect(validateJsonSchemaValue(tools[2]!.output.schema, library)).toEqual([])
      expect(validateJsonSchemaValue(tools[2]!.output.schema, { ...library, papers: [{ ...imported.paper, extra: true }] })).not.toEqual([])
      const query = { query: 'Example' }, hits = search.papers.map(p => ({ sourceId: p.sourceId, title: p.title, year: p.year, venue: p.source, hasPdf: false, ...(URL.parse(p.url) ? { url: new URL(p.url).href } : {}) }))
      expect(tools[0]!.output.presentationMeta!(query, search as never)).toEqual({ variant: 'search', ...query, totalHits: 5, sourcesChecked: sourceNames, hits, degraded: false, reason: '' })
      const unsafe = { ...search, papers: [{ ...sample, url: 'https://user:pass@example.org/a' }, { ...sample, url: 'file:///local' }] }
      const unsafeMeta = tools[0]!.output.presentationMeta!(query, unsafe as never) as { hits: unknown[] }
      expect(unsafeMeta.hits).toHaveLength(2)
      for (const hit of unsafeMeta.hits) expect(hit).not.toHaveProperty('url')
      const many = { ...search, papers: Array.from({ length: 12 }, (_, i) => ({ ...sample, title: `Title-${i + 1}` })) }
      expect(tools[0]!.output.presentationMeta!(query, many as never)).toMatchObject({ totalHits: 12, hits: many.papers.slice(0, 5).map(p => expect.objectContaining({ title: p.title })) })
      const rendered = JSON.stringify(tools[0]!.output.render(query, many as never))
      expect(rendered).toContain('[10] Title-10 (2025)'); expect(rendered).not.toContain('Title-11'); expect(rendered).not.toContain('authors')
      expect(tools[1]!.output.presentationMeta!({ paper }, imported as never)).toEqual({ kind: 'artifact', artifactType: 'paper', address: 'werden:paper/' + imported.paper.paperId, title: sample.title, deliverableKind:'paper', version:null, verifiedCount:0, degradedReason:'', summary:'题录已入库 · 暂无本地 PDF', path: expect.stringContaining(imported.paper.paperId), degraded: false, reason: '' })
      expect(tools[2]!.output.presentationMeta!({query:'xamp'}, library as never)).toEqual({ variant: 'search', query: 'xamp', totalHits: 1, hits: [{ paperId: imported.paper.paperId, sourceId:paper!.sourceId, title: sample.title, year: 2025, venue:'pubmed', hasPdf:false, url:paper!.url }], degraded: false, reason: '' })
      const pdfDir = join(w.pathFor('libraryPapers'), imported.paper.paperId)
      mkdirSync(pdfDir, { recursive: true })
      const pdf = join(pdfDir, 'source.pdf')
      for (const [bytes,hasPdf] of [['not a PDF',false],['%PDF-1.7',true]] as const) {
        writeFileSync(pdf, bytes)
        const local = await tools[2]!.execute({query:'xamp'},exec)
        expect(tools[2]!.output.presentationMeta!({query:'xamp'}, local as never)).toMatchObject({hits:[{hasPdf}]})
        const external = await tools[0]!.execute(query,exec)
        expect(tools[0]!.output.presentationMeta!(query,external as never)).toMatchObject({hits:expect.arrayContaining([expect.objectContaining({sourceId:paper!.sourceId,paperId:imported.paper.paperId,hasPdf})])})
      }
      const batchArgs = {identifiers:['PMID:1234','invalid','1234','arxiv:2501.12345']}
      const batch = await tools[1]!.execute(batchArgs,exec)
      expect(validateJsonSchemaValue(tools[1]!.output.schema,batch)).toEqual([])
      expect(batch).toMatchObject({paper:null,degraded:true,batch:{importedCount:2,duplicateCount:1,failedCount:1,
        results:[{status:'imported',paperId:imported.paper.paperId},{status:'failed',reason:expect.any(String)},
          {status:'duplicate',paperId:imported.paper.paperId},{status:'imported'}]}})
      expect(tools[1]!.output.presentationMeta!(batchArgs,batch as never)).toMatchObject({totalHits:2,degraded:true,title:expect.stringContaining('失败 1 项')})
      expect(JSON.stringify(tools[1]!.output.render(batchArgs,batch as never))).toContain('仅导入题录')
      for (const identifiers of [[], [' '], Array(51).fill('1234')]) {
        await expect(tools[1]!.execute({identifiers},exec)).rejects.toThrow('1–50')
      }
      await expect(tools[1]!.execute({...batchArgs,identifier:'1234'},exec)).rejects.toThrow('之一')
      const stop = new AbortController()
      const cancelled = catalogTools(w,{fetch:async () => { stop.abort(); throw stop.signal.reason }})
      await expect(cancelled[1]!.execute(batchArgs,{...exec,signal:stop.signal})).rejects.toMatchObject({name:'AbortError'})
      const failed = await tools[1]!.execute({identifier:'invalid'}, exec)
      expect(tools[1]!.output.presentationMeta!({identifier:'invalid'}, failed as never)).not.toHaveProperty('kind')
      await expect(tools[1]!.execute({paper,identifier:'1234'},exec)).rejects.toThrow('之一')
    }finally{await ctx.fiber.dispose();rmSync(root,{recursive:true,force:true})}
  })
  it('exposes exactly three schema-backed operations, rejects an unbound session and admits a bound specialist',async()=>{
    const root=mkdtempSync(join(tmpdir(),'werden-catalog-tools-')),ctx=new Context()
    try{
      await ctx.plugin(workspace,{dataRoot:root}).await()
      const w=ctx.werdenWorkspace
      w.upsertTopic({id:'a',slug:'alpha',title:'A',phase:'surveying',updatedAt:0})
      w.bindSession({sessionId:'lit',topicId:'a',presetId:'werden-literature',title:'文献'})
      w.bindSession({sessionId:'idea',topicId:'a',presetId:'werden-ideation',title:'构想'})
      const tools=catalogTools(w,{fetch:network()}),signal=new AbortController().signal
      expect(tools.map(t=>t.name)).toEqual(['werden_paper_search_external','werden_paper_import','werden_library_search'])
      await expect(tools[0]!.execute({query:'q'},{signal} as Parameters<typeof tools[number]['execute']>[1])).rejects.toThrow('可读取公共素材库')
      for (const id of ['lit','idea']) {
        await expect(tools[0]!.execute({query:'Example'},{agent:{id},signal} as Parameters<typeof tools[number]['execute']>[1])).resolves.toMatchObject({degraded:false,papers:expect.any(Array)})
      }
    }
    finally{await ctx.fiber.dispose();rmSync(root,{recursive:true,force:true})}
  })
})
