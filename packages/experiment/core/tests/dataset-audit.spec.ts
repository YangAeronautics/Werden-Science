import { createHash } from 'node:crypto'
import { deriveBodyFromDoc } from '@werden-science/dsh-contracts'
import { describe,expect,it } from 'vitest'
import { registerDataset,submitAudit } from '../src/dataset-audit.ts'

const dataset:any={schemaVersion:1,datasheet:{originKind:'self_collected',description:'test',collectionProtocolSummary:'fixed protocol',releasePolicy:'private_restricted',containsHumanOrPrivateData:false},storage:{mode:'bundled_assets',bundledPaths:['assets/data.csv'],manifestSha256:'0'.repeat(64)},cohortCounts:[{unitName:'rows',count:2,computedByScriptPath:'draft/count.py'}],columns:[{name:'id',dtype:'int',missingRate:0,rangeOrSummary:'1-2'}],exclusionLog:[],qualityAudit:{duplicateCount:0,warnings:[]}}
const exp:any={schemaVersion:1,protocol:{kind:'confirmatory',objective:'test',variables:{independent:[],dependent:[],controlled:[]},baselines:[],successAndKillCriteria:{primaryMetric:'score',expectedDirection:'higher',killThreshold:'<0.1'},lock:{locked:false,postLockAmendments:[]}},repoRefs:[],runs:[],resultTables:[],evidenceChain:{evalIntegrityAudit:{auditorAgentId:'x',overallStatus:'pending',checks:{dataLeakage:{status:'na',note:''},metricSemantics:{status:'na',note:''},alignmentAndEdgeCases:{status:'na',note:''},formulaVsCode:{status:'na',note:''},conversionPenaltyChecks:[]}},claims:[],finalVerdict:{status:'pending',summary:''}}}

describe('dataset registration and audit write boundaries',()=>{
 it('hashes real bundled bytes and rejects unscoped paths',async()=>{
  const bytes=Buffer.from('id,value\n1,2\n')
  const doc=await registerDataset(dataset,async p=>{if(p!=='assets/data.csv'&&p!=='draft/count.py')throw Error('missing');return p.endsWith('.csv')?bytes:Buffer.from('count')})
  expect(doc.storage.manifestSha256).toMatch(/^[a-f0-9]{64}$/)
  const split={...dataset,splitIndexPath:'assets/splits.json',splitManifest:{strategy:'random',splits:[{name:'train',count:1,ratio:0.5},{name:'test',count:1,ratio:0.5}],crossSplitOverlapCount:0,preparedByScriptPath:'draft/split.py'}}
  const leaky=await registerDataset(split,async p=>p==='assets/splits.json'?Buffer.from(JSON.stringify([{id:'x',split:'train'},{id:'x',split:'test'}])):Buffer.from('ok'))
  expect(leaky.splitManifest?.crossSplitOverlapCount).toBe(1)
  await expect(registerDataset({...dataset,storage:{...dataset.storage,bundledPaths:['../outside.csv']}},async()=>bytes)).rejects.toThrow()
 })
 it('issues the scan only from complete index bytes; unscanned zeros remain pending', async () => {
  const splitManifest = { strategy: 'random', splits: [{ name: 'train', count: 1, ratio: 0.5 }, { name: 'test', count: 1, ratio: 0.5 }], crossSplitOverlapCount: 0, preparedByScriptPath: 'draft/split.py' }
  const unscanned = { ...dataset, datasheet: { ...dataset.datasheet, rowUnit: 'reading', hasHeader: true }, columns: [{ ...dataset.columns[0], description: 'reading ID' }], splitManifest }
  const pending = await registerDataset({ document: unscanned }, async () => Buffer.from('script'))
  expect(pending.datasheet).toMatchObject({ rowUnit: 'reading', hasHeader: true })
  expect(pending.columns[0]?.description).toBe('reading ID')
  expect(pending.splitManifest).not.toHaveProperty('scan')
  expect(deriveBodyFromDoc('dataset', pending).leakageCheckStatus).toBe('pending')
  const splitIndexPath = 'draft/index.json', document = { ...unscanned, splitIndexPath }
  const rows = [{ id: 'a', split: 'train' }, { id: 'b', split: 'test' }]
  const bytes = Buffer.from(JSON.stringify({ rows }))
  const checked = await registerDataset({ document }, async path => path === splitIndexPath ? bytes : Buffer.from('script'))
  expect(checked.splitManifest?.scan).toEqual({ indexPath: splitIndexPath, indexSha256: createHash('sha256').update(bytes).digest('hex'), scannedAt: expect.any(String), rowCount: 2, overlapCount: 0 })
  expect(deriveBodyFromDoc('dataset', checked).leakageCheckStatus).toBe('pass')
  await expect(registerDataset({ document: checked }, async () => bytes)).rejects.toThrow('仅可由服务端')
  for (const index of [[], rows.slice(0, 1), [rows[0], rows[0]], [...rows, rows[0]], [{ id: 'a', split: 'other' }, rows[1]], [{ id: 'x', sampleId: 'y', split: 'train' }, rows[1]]]) {
    await expect(registerDataset({ document }, async () => Buffer.from(JSON.stringify(index)))).rejects.toMatchObject({ code: 'INVALID_DATASET_DOCUMENT' })
  }
  const cancel = new AbortController()
  await expect(registerDataset({ document }, async path => { if (path === splitIndexPath) cancel.abort(); return bytes }, cancel.signal)).rejects.toMatchObject({ name: 'AbortError' })
 })
 it('preserves a declared external manifest hash instead of fabricating one',async()=>{
  const declared='b'.repeat(64)
  const external={...dataset,storage:{mode:'external_pointer',externalPointer:{uriOrPath:'s3://bucket/data',totalSizeHuman:'2 GB'},manifestSha256:declared}}
  const reads:string[]=[]
  const doc=await registerDataset(external,async path=>{reads.push(path);return Buffer.from('script bytes')})
  expect(doc.storage.manifestSha256).toBe(declared)
  expect(reads).toEqual(['draft/count.py'])
  await expect(registerDataset({...external,storage:{...external.storage,manifestSha256:undefined}},async()=>Buffer.from(''))).rejects.toMatchObject({code:'INVALID_DATASET_DOCUMENT'})
 })
 it('requires a full independent review and changes only the audit record',()=>{
  const result=submitAudit('experiment',exp,{checks:{dataLeakage:{status:'pass',note:'clean'},metricSemantics:{status:'pass',note:'valid'},alignmentAndEdgeCases:{status:'pass',note:'aligned'},formulaVsCode:{status:'warning',note:'manual'}}}) as any
  expect(result.evidenceChain.evalIntegrityAudit.overallStatus).toBe('warning')
  expect(result.evidenceChain.evalIntegrityAudit.auditorAgentId).toBe('werden-audit-referee')
  expect(() => submitAudit('experiment', exp, { auditorAgentId: 'model-owner' })).toThrow('审计身份')
  expect(result.protocol).toEqual(exp.protocol)
  expect(()=>submitAudit('experiment',exp,{checks:{}})).toThrow()
 })
})
