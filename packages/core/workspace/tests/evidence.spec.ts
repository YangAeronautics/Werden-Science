import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect,it } from 'vitest'
import * as workspace from '../src/index.ts'

it('counts distinct normalized terms, including one/two-character Chinese, across evidence and metadata', async () => {
 const root = mkdtempSync(join(tmpdir(), 'werden-candidates-')), ctx = new Context()
 try {
   await ctx.plugin(workspace, { dataRoot: root }).await()
   const ws = ctx.werdenWorkspace
   ws.upsertTopic({ id:'t', slug:'search', title:'Search', phase:'surveying', updatedAt:0 })
   const { paperId } = ws.paperCatalog.import({ source:'crossref', sourceId:'a', title:'A', authors:[], year:null, doi:null, arxiv:null, pmid:null, url:'' }, 't')
   ws.evidence.saveParse({ paperId, parseId:'p', quality:'text-only', blocks:['图像分析','second','unrelated'].map(text => ({ text, kind:'text', page:null, bbox:null })) })
   const [first,second,third] = ws.evidence.materialsForParse('p').map(m => m.materialId)
   const query = '图 分析 ｓｅｃｏｎｄ 图'
   expect(ws.evidence.searchCandidates(query)).toEqual(expect.arrayContaining([
     { id:first, coverage:2/3 }, { id:second, coverage:1/3 }, { id:third, coverage:0 },
   ]))
   expect(ws.evidence.searchCandidates(query,new Set([first!]),new Map([[first!, '图 second']]))).toEqual([{ id:first, coverage:1 }])
 } finally { await ctx.fiber.dispose(); rmSync(root,{recursive:true,force:true}) }
})

it('resolves earlier quoted text after reparse and never invents a bounding box for plain text',async()=>{
 const root=mkdtempSync(join(tmpdir(),'werden-anchors-')),ctx=new Context()
 try{await ctx.plugin(workspace,{dataRoot:root}).await();const w=ctx.werdenWorkspace;w.upsertTopic({id:'t',slug:'test',title:'Test',phase:'surveying',updatedAt:0});const paper=w.paperCatalog.import({source:'crossref',sourceId:'source-1',title:'Measurement',authors:[],year:null,doi:null,arxiv:null,pmid:null,url:''},'t');const paperId=paper.paperId
 const first=w.evidence.saveParse({paperId,parseId:'parse-A',quality:'layout',blocks:[{kind:'table',page:3,bbox:[3,4,50,80],text:'Measured length: 5 cm.'}]});const anchor=first.blocks[0]!
 expect(w.evidence.latestParseForPaper(paperId)).toEqual({parseId:'parse-A',quality:'layout',anchorCount:1})
 w.evidence.saveParse({paperId,parseId:'parse-B',quality:'text-only',blocks:[{kind:'text',page:2,bbox:null,text:'New transcription.'}]});expect(w.evidence.latestParseForPaper(paperId)).toEqual({parseId:'parse-B',quality:'text-only',anchorCount:1});expect(w.evidence.anchor(anchor.anchorId)).toMatchObject({parseId:'parse-A',page:3,text:'Measured length: 5 cm.',precision:'bbox'});expect(w.evidence.anchors('parse-B')[0]).toMatchObject({bbox:null,precision:'page'});expect(w.evidence.searchMaterials('length')[0]?.anchorId).toBe(anchor.anchorId)
 expect(()=>w.evidence.saveParse({paperId,parseId:'parse-A',quality:'layout',blocks:[{kind:'text',text:'overwrite',page:null,bbox:null}]})).toThrow('不可覆盖');expect(()=>w.evidence.saveParse({paperId,parseId:'invalid',quality:'text-only',blocks:[{kind:'text',text:'bad',page:1,bbox:[0,0,10,10]}]})).toThrow('定位框');expect(w.evidence.readParse('invalid')).toBeUndefined()
 }finally{await ctx.fiber.dispose();rmSync(root,{recursive:true,force:true})}
})
