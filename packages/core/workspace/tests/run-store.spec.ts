import { mkdtempSync, rmSync } from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { RunStore } from '../src/run-store.ts'
import {Context} from '@deepseek-ai/cordis'
import {expect,it} from 'vitest'
import * as workspace from '../src/index.ts'

it('lists every active run even after more than 500 newer history entries', () => {
  const db = new DatabaseSync(':memory:')
  try {
    const store = new RunStore(db, fn => fn(), () => {})
    const create = () => store.create({ agentId: 'sample', agentRevision: 1, runtime: 'dsh-native', summary: 'Run' })
    const waiting = store.update(create().runId, { status: 'waiting_approval' })
    for (let i = 0; i < 501; i++) store.update(create().runId, { status: 'completed' })
    create() // pending
    store.update(create().runId, { status: 'failed' })
    store.update(create().runId, { status: 'interrupted' })
    expect(store.listActive()).toEqual([waiting])
    expect(store.list(undefined, 1000)).toHaveLength(500)
    expect(store.contributionRuns(501).truncated).toBe(true)
    expect(store.contributionRuns(1000).truncated).toBe(false)
    expect(store.contributionRuns(1000).rows.at(-1)).toEqual(waiting)

    const activeIds = new Set([waiting.runId])
    for (let i = 0; i < 500; i++) activeIds.add(store.update(create().runId, { status: 'running' }).runId)
    expect(new Set(store.listActive().map(run => run.runId))).toEqual(activeIds)
  } finally {
    db.close()
  }
})

it('preserves actual usage and marks a waiting external run interrupted on restart',async()=>{
  const root=mkdtempSync(join(tmpdir(),'werden-runs-'));let ctx=new Context()
  try{
    await ctx.plugin(workspace,{dataRoot:root}).await()
    const store=ctx.werdenWorkspace.runs
    const run=store.create({agentId:'sample',agentRevision:2,runtime:'codex',summary:'Review measurements',sessionId:'original-supervisor'})
    expect(run.tokensOut).toBeNull()
    store.update(run.runId,{status:'waiting_approval',activity:'waiting_approval',tokensIn:12})
    await ctx.fiber.dispose();ctx=new Context();await ctx.plugin(workspace,{dataRoot:root}).await()
    expect(ctx.werdenWorkspace.runs.list('sample')).toMatchObject([{status:'interrupted',tokensIn:12,tokensOut:null}])
    expect(ctx.werdenWorkspace.getOperation(`run-relay:${run.runId}`)).toMatchObject({status:'pending',kind:'relay',payload:{sessionId:'original-supervisor'}})
    expect(()=>ctx.werdenWorkspace.runs.update(run.runId,{status:'running'})).toThrow('任务已结束')
  }finally{await ctx.fiber.dispose();rmSync(root,{recursive:true,force:true})}
})
