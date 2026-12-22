import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it, vi } from 'vitest'
import * as bridge from '../src/index.ts'

const event = (seq:number,type:string,data:object) => ({event:{seq,type,data}})
const sensitive = '先别在这个方向上花算力了'
const page = { records:[event(1,'turn/start',{}),event(2,'user/message',{source:{kind:'user'},content:sensitive}),
  event(3,'turn/end',{reason:{kind:'completed'}})] }

async function setup() {
  const dataRoot = mkdtempSync(join(tmpdir(),'capture-'))
  const ctx = new Context()
  await ctx.plugin(workspace,{dataRoot}).await()
  const ws = ctx.werdenWorkspace
  ws.upsertTopic({id:'alpha',slug:'alpha',title:'Alpha',phase:'surveying',updatedAt:0},0)
  ws.bindSession({sessionId:'main',presetId:'werden-supervisor',topicId:'alpha',title:'main'})
  const events = vi.fn(async (_:unknown,_signal:AbortSignal) => page)
  const register = vi.fn(()=>()=>{})
  for (const [key, service] of Object.entries({webServer:{register},connection:{fetch:{register}},
    sessionController:{events},werdenAgents:{listDomains:()=>[]}})) ctx.provide(key as never,service as never)
  const start = async () => { const fiber = ctx.plugin(bridge); await fiber.await(); return fiber }
  const append = (sessionId='main',extra={}) => ws.appendEvent('session-message',{sessionId,eventType:'turn/end',hostSeq:3,...extra})
  const wait = () => vi.waitFor(()=>expect(ws.continuityCapture.cursor()).toBe(ws.latestEventSeq()))
  const close = async () => { await ctx.fiber.dispose(); rmSync(dataRoot,{recursive:true,force:true}) }
  return {ctx,ws,events,start,append,wait,close,register}
}

it('runs without an llm, rechecks bindings, saves a fallback once, and never stores the human sentence',async()=>{
  const f = await setup()
  try {
    await f.start()
    expect(f.register).toHaveBeenCalled()
    f.append('ordinary'); f.append('main',{private:true}); await f.wait()
    expect(f.events).not.toHaveBeenCalled()
    f.append(); f.append(); await f.wait()
    expect(f.events).toHaveBeenCalledTimes(1)
    expect(f.events.mock.calls[0]?.[0]).toEqual({throughSeq:3,address:{kind:'session',sessionId:'main'},maxMessages:100,turnWindow:{minMessages:1,minTurns:1}})
    const read = f.ws.continuityCapture.read('alpha')
    expect(read).toMatchObject({degraded:true,reason:'CONTINUITY_MODEL_UNAVAILABLE',clues:[{sessionId:'main',hostSeq:3}]})
    expect(JSON.stringify(read)).not.toContain(sensitive)
  } finally { await f.close() }
})

it('never calls a model for a role conflict or missing source on an otherwise valid turn', async()=>{
  const f = await setup()
  try {
    const prepareCall = vi.fn()
    f.ctx.provide('llm' as never,{prepareCall} as never)
    const modelCatalog = vi.fn(()=>({default:{provider:'test',model:'test'}}))
    Object.assign(f.ctx.get('sessionController') as object,{modelCatalog})
    await f.start()
    const payloads = [{role:'user',content:sensitive},{role:'developer',source:{kind:'user'},content:sensitive},
      {source:{kind:'user'},message:{source:{kind:'runtime-context'}},content:sensitive}]
    for (const [i,data] of payloads.entries()) {
      const seq = 3*(i+1)
      f.events.mockResolvedValueOnce({records:[event(seq-2,'turn/start',{}),event(seq-1,'user/message',data),event(seq,'turn/end',{reason:{kind:'completed'}})]})
      f.append('main',{hostSeq:seq}); await f.wait()
    }
    expect(f.events).toHaveBeenCalledTimes(3)
    expect(modelCatalog).not.toHaveBeenCalled()
    expect(prepareCall).not.toHaveBeenCalled()
    expect(f.ws.continuityCapture.read('alpha')).toEqual({clues:[],degraded:false})
  } finally { await f.close() }
})

it('aborts a stuck cold read on dispose and resumes from the previous cursor at startup',async()=>{
  const f = await setup()
  try {
    const fiber = await f.start(); await f.wait()
    const before = f.ws.continuityCapture.cursor()
    f.events.mockImplementationOnce(()=>new Promise(()=>{}))
    f.append()
    await vi.waitFor(()=>expect(f.events).toHaveBeenCalledOnce())
    await fiber.dispose()
    expect(f.events.mock.calls[0]?.[1].aborted).toBe(true)
    expect(f.ws.continuityCapture.cursor()).toBe(before)
    await f.start(); await f.wait()
    expect(f.ws.continuityCapture.read('alpha').clues).toHaveLength(1)
    expect(f.events).toHaveBeenCalledTimes(2)
  } finally { await f.close() }
})

it('exposes history failures without retaining exception details or fabricating a clue',async()=>{
  const f = await setup()
  try {
    f.events.mockRejectedValueOnce(new Error('secret'))
    await f.start(); f.append(); await f.wait()
    expect(f.ws.continuityCapture.read('alpha')).toEqual({clues:[],degraded:true,reason:'CONTINUITY_HISTORY_UNAVAILABLE'})
  } finally { await f.close() }
})
