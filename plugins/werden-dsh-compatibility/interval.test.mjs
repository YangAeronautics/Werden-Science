import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkInterval } from './interval.mjs'

function fixture() {
  const versions = ['1.0.0-rc.10', '1.0.0-rc.9', '1.0.0-alpha.1']
  const id = {artifact: 'a'.repeat(40), platform:'win32-x64', channel:'github-prebuilt'}
  const results = versions.flatMap(version => ['Web','Desktop'].map(surface => ({ ...id, version, surface, status:'PASS', evidence:`${version}/${surface}` })))
  return {...id, source:'fixture only', versions, target:versions[0], floor:versions[2], preflight:'PASS', preflightEvidence:'gate', results}
}

test('complete descending list including numeric prerelease order', () => {
  const f=fixture(), result=checkInterval(f)
  assert.deepEqual(result.contiguous,f.versions)
  assert.equal(result.firstGap,null)
})
test('missing middle release stops before a later success', () => {
  const f=fixture(); f.results.splice(2,2)
  const r=checkInterval(f)
  assert.deepEqual(r.contiguous,[f.target]); assert.equal(r.firstGap.version,f.versions[1])
})
test('Web alone is not a dual-end result',()=>{
  const f=fixture(); f.results.splice(1,1)
  assert.equal(checkInterval(f).lowestRecorded,null)
})
for (const status of ['FAIL','BLOCKED','NOT_RUN','EXTERNAL_REQUIRED']) test('stop on '+status,()=>{
  const f=fixture(); f.results[3].status=status
  const r=checkInterval(f); assert.equal(r.lowestRecorded,f.target); assert.equal(r.firstGap.issues[0].reason,status)
})
for (const [field,other] of Object.entries({artifact:'b'.repeat(40), platform:'linux-x64',channel:'npm',evidence:'  '})) test('reject different or missing '+field,()=>{
  const f=fixture(); f.results[1][field]=other
  assert.equal(checkInterval(f).lowestRecorded,null)
})
test('no preflight evidence, no eligible interval',()=>{
  const f=fixture(); delete f.preflightEvidence; assert.equal(checkInterval(f).lowestRecorded,null)
  f.preflightEvidence='receipt'; f.preflight='BLOCKED'; assert.equal(checkInterval(f).lowestRecorded,null)
})
test('do not infer unrequested lower releases',()=>{
  const f=fixture(); f.floor=f.target; assert.deepEqual(checkInterval(f).contiguous,[f.target])
})
test('reject duplicate rows, reused evidence, skipped status and incorrect version order',()=>{
  for (const change of [f=>f.results.push(f.results[0]),f=>{f.results[1].evidence=f.results[0].evidence},f=>{f.results[1].status='SKIP'},f=>f.versions.reverse(),f=>f.versions.splice(1,0,f.target),f=>{f.versions[1]='not-a-version'},f=>{f.versions=[]}]) {
    const f=fixture(); change(f); assert.throws(()=>checkInterval(f),TypeError)
  }
})
