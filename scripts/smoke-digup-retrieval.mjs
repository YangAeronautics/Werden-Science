// Read-only model smoke. Supply DIGUP_EXECUTABLE or install `digup` on PATH.
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDigupCommands } from '../packages/retrieval/digup/src/commands.ts'
import { VectorIndex, rankHybrid } from '../packages/retrieval/digup/src/vectors.ts'
import { createRetriever } from '../packages/retrieval/digup/src/service.ts'

const root=await mkdtemp(join(tmpdir(),'werden-digup-smoke-'))
let index
try {
  const commands=createDigupCommands((args,input,signal)=>new Promise((resolve,reject)=>{
    const child=execFile(process.env.DIGUP_EXECUTABLE || 'digup',args,{cwd:root,signal,windowsHide:true,timeout:120000,maxBuffer:8*1024*1024},(error,stdout)=>error?reject(error):resolve(stdout))
    child.stdin.on('error',reject)
    child.stdin.end(input)
  }))
  const signal=AbortSignal.timeout(180000)
  const {tier,reason}=await commands.status(signal)
  const imagePath=process.env.DIGUP_SMOKE_IMAGE
  if(tier==='R0') {console.error(JSON.stringify({status:'EXTERNAL_REQUIRED',reason})); process.exitCode=2}
  else {
    const query='Drosophila fruit fly genome sequencing drosophila melanogaster chromosome'
    const texts=[query,...Array(12).fill('Latin grammar conjugation of classical verbs')]
    const docs=await commands.embed('text',texts,signal)
    const needle=await commands.embed('text',[query],signal,'query')
    if(docs.degraded || needle.degraded || docs.fingerprint!==needle.fingerprint) throw Error(docs.reason || needle.reason || 'Incompatible model fingerprint')
    index=new VectorIndex(join(root,'search-vectors.db'))
    const ids=texts.map((_,i)=>String(i))
    index.upsertMany(ids.map((id,i)=>({materialId:id,anchorId:`anchor-${id}`,modality:'text',vector:docs.vectors[i],fingerprint:docs.fingerprint})))
    const ranked=rankHybrid(needle.vectors[0],index.candidates(ids,needle.fingerprint),new Map())
    if(ranked[0]?.anchorId!=='anchor-0') throw Error('Expected the matching document to be the strongest semantic hit')
    let imageHit = null
    if (imagePath) {
      if (tier !== 'R2') throw Error('An R2 worker is required for the requested image smoke')
      const media = await commands.embed('image',[imagePath],signal)
      if (media.degraded || media.fingerprint !== needle.fingerprint) throw Error(media.reason || 'Image embedding space mismatch')
      index.upsert({materialId:'image',anchorId:'anchor-image',modality:'image',vector:media.vectors[0],fingerprint:media.fingerprint})
      imageHit = rankHybrid(media.vectors[0],index.candidates(['image'],media.fingerprint),new Map(),0.35,true)[0]?.anchorId
      if (imageHit !== 'anchor-image') throw Error('Expected an image vector roundtrip')
      // Ensure the same full native worker accepts both R2 text and image operations.
      const crossModalNeedle = await commands.embed('text',[query],signal,'query','R2')
      if (crossModalNeedle.degraded || crossModalNeedle.fingerprint !== media.fingerprint) throw Error(crossModalNeedle.reason || 'R2 query fingerprint mismatch')
      rankHybrid(crossModalNeedle.vectors[0],index.candidates(['image'],media.fingerprint),new Map(),0.35,true)
    }
    const insight = {insightId:'smoke-insight',revision:1,status:'draft',doc:{
      statement:'Acoustic resonance stabilization in hypersonic boundary layers',scope:'Reduced-order flow model',searchHooks:{keywords:[],subClaims:[]},
    }}
    const excerpt = 'The measured growth rate fell after the surface pressure was modulated.'
    let activeParseId = 'smoke-parse'
    const retriever = createRetriever(commands,()=>({
      knowledge:{getInsight:id=>id===insight.insightId ? insight : null,listEvidence:()=>[
        {stance:'support',sourceKind:'paper',paperId:'smoke-paper',anchorId:'anchor-insight-source',excerpt},
      ]},
      evidence:{anchor:()=>({paperId:'smoke-paper',parseId:'smoke-parse',text:excerpt})},
      materialIngest:{getSource:()=>({activeParseId})},
    }),()=>{})
    let insightHit
    try {
      const phrase = 'Stabilizing hypersonic boundary layers with acoustic resonance'
      const result = await retriever.searchInsights(phrase,[insight.insightId],signal)
      insightHit = result.hits[0]
      if (result.degraded || insightHit?.insightId !== insight.insightId || insightHit.anchorId !== 'anchor-insight-source') {
        throw Error(result.reason || 'Expected the distinct draft Insight with its checked source anchor')
      }
      activeParseId = 'new-parse'
      const stale = await retriever.searchInsights(phrase,[insight.insightId],signal)
      if (stale.hits[0]?.anchorId !== null) throw Error('Prior parse must not appear as current support')
    } finally { retriever.dispose() }
    console.log(JSON.stringify({status:'PASS',tier,modality:imageHit ? 'text+image' : 'text',fingerprint:needle.fingerprint,dimensions:needle.vectors[0].length,indexed:ids.length+Number(Boolean(imageHit)),hit:ranked[0].anchorId,imageHit,insightHit}))
  }
} finally { index?.close(); await rm(root,{recursive:true,force:true}) }
