import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import * as plugin from '../src/index.ts'

async function fixture() {
  const ctx = new Context(); let handler: ((req:IncomingMessage,res:ServerResponse)=>Promise<void>) | undefined
  const server=createServer((req,res)=> handler ? void handler(req,res) : res.writeHead(404).end()); await listenFetchSafeServer(server)
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`
  const events:{seq:number,type:string,payload:Record<string,unknown>}[]=[]
  const binding={sessionId:'mine',presetId:'werden-supervisor',topicId:'test-topic',title:'Topic session',runtime:'dsh-native',state:'active'}
  const workspace={evidence:{anchor:(id:string)=>({anchorId:id,parseId:'p1',page:1,precision:'page',bbox:null})},listBindings:()=>[binding],getBinding:(id:string)=> id==='mine'?binding:undefined,snapshot:()=>({nodes:[{id:'n1',kind:'literature'}],edges:[],topics:[]}),topicObjectSnapshot:()=>({topics:[],objects:[],objectEdges:[],ghostObjects:[]}),canvasObjectGraph:()=>({topics:[],objects:[],objectEdges:[],ghostObjects:[],topicCanvases:[]}),listOperations:()=>[],runs:{runningObjectIds:()=>[],listActive:()=>[]},getActiveObjectScope:async(id:string)=>id==='99820000-0000-4000-8000-000000000001'?{kind:'survey'}:null,listCustomPresets:()=>[],latestEventSeq:()=>events.length,eventsSince:(n:number)=>events.slice(n),appendEvent(type:string,payload:Record<string,unknown>){ const e={seq:events.length+1,type,payload}; events.push(e); ctx.emit('werden-science/event',e) }}
  const send=vi.fn(async()=>({opId:'op-1'})); const state=vi.fn(async()=>({running:false})); const ensureSession=vi.fn(async()=>binding)
  for(const [key,value] of Object.entries({webServer:{register:(r:{path:string,handler:typeof handler})=>{expect(r.path).toBe('/werden/api');handler=r.handler;return ()=>{handler=undefined}}},connection:{fetch:{register:()=>async()=>{}},admit:(req:IncomingMessage)=> req.headers.cookie==='owner' ? {peer:{principal:{kind:'owner'},signal:new AbortController().signal}} : {rejection:401}},werdenWorkspace:workspace,werdenObjects:{read:async(_id:string,file:string,n:number)=>`${file}:${n}`},werdenAgents:{listDomains:()=>[],sendToSession:send,ensureSession},sessionController:{state,prompt:send,events:async()=>({records:[],hasMore:false})}})) ctx.provide(key as never,value as never)
  const fiber=ctx.plugin(plugin); await fiber.await(); const get=(path:string)=>fetch(base+path,{headers:{cookie:'owner'}})
  const post=(path:string,value:unknown)=>fetch(base+path,{method:'POST',headers:{cookie:'owner','content-type':'application/json'},body:JSON.stringify(value)})
  const close=async()=>{await ctx.fiber.dispose(); server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()))}
  return {ctx,base,workspace,fiber,get,post,close,send,state,ensureSession}
}
it('serves the pinned pdf.js worker under the owner prefix',async()=>{
 const f=await fixture(); try {
  const res=await f.get('pdf-worker')
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toContain('text/javascript')
  expect(Number(res.headers.get('content-length'))).toBeGreaterThan(100_000)
  expect((await res.arrayBuffer()).byteLength).toBe(Number(res.headers.get('content-length')))
 } finally { await f.close() }
})
it('serves only registered survey reports and rejects paths and unowned reads',async()=>{
 const f=await fixture();try{const address='werden:survey/99820000-0000-4000-8000-000000000001',route=`resource?address=${encodeURIComponent(address)}&version=2`;expect((await fetch(f.base+route)).status).toBe(401);expect(await(await f.get(route)).json()).toEqual({address,version:2,text:'report.md:2'});expect((await f.get(route.replace('000001','000002'))).status).toBe(404);expect((await f.get('resource?address=../../private')).status).toBe(400);expect((await f.get(route.replace('version=2','version=-1'))).status).toBe(400)}finally{await f.close()}
})
it('reads an immutable citation address through the owner boundary',async()=>{const f=await fixture();try{const route='resource?address=werden:anchor/99820000-0000-4000-8000-000000000001';expect((await fetch(f.base+route)).status).toBe(401);expect(await(await f.get(route)).json()).toMatchObject({kind:'anchor',resource:{parseId:'p1',page:1,bbox:null}});expect((await f.get(route+'&version=1')).status).toBe(400)}finally{await f.close()}})
it('frames JSON replies so the client can finish reading them',async()=>{
  const f=await fixture(); try {
    const address='werden:survey/99820000-0000-4000-8000-000000000001'
    const response=await f.get(`resource?address=${encodeURIComponent(address)}&version=2`)
    const text=await response.text()
    expect(response.status).toBe(200)
    expect(response.headers.get('content-length')).toBe(String(Buffer.byteLength(text)))
    expect(response.headers.get('cache-control')).toContain('no-transform')
  } finally {await f.close()}
})
it('authenticates before reading and never sends to an unmanaged session',async()=>{
  const f=await fixture(); try {
    expect((await fetch(f.base+'snapshot')).status).toBe(401)
    expect((await f.get('sessions/ordinary')).status).toBe(404);expect(f.state).not.toHaveBeenCalled()
    expect((await f.post('sessions/ordinary/prompt',{text:'hello'})).status).toBe(404);expect(f.send).not.toHaveBeenCalled()
    expect(await (await f.post('sessions/mine/prompt',{text:'hello'})).json()).toEqual({opId:'op-1'})
    expect(await (await f.post('sessions/mine/import',{source:'claude-code',foreignSessionId:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'})).json()).toMatchObject({degraded:true,reason:'PLUGIN_ABSENT',running:false})
  } finally {await f.close()}
})
it('reconciles a persisted native binding before reading its snapshot', async () => {
  const f = await fixture()
  try {
    const response = await f.get('sessions/mine')
    expect(response.status).toBe(200)
    expect(f.ensureSession).toHaveBeenCalledWith({ sessionId: 'mine', topicId: 'test-topic' }, expect.any(AbortSignal))
  } finally { await f.close() }
})
it('projects optional OIDC account snapshot summary with zero hard dependency and degrades cleanly on error', async () => {
  const f = await fixture()
  try {
    // 1. Without werdenAccount registered -> snapshot returns account: null
    const snapWithout = await (await f.get('snapshot')).json()
    expect(snapWithout.account).toBeNull()
    expect(snapWithout.firstRun).toBeUndefined()

    // 2. With optional werdenAccount service registered -> snapshot includes the OIDC summary only
    let shouldFail = false
    f.ctx.provide('werdenAccount' as never, {
      getSnapshotSummary: async () => {
        if (shouldFail) throw new Error('upstream timeout')
        return {
          status: 'authenticated',
          apiConfigured: true,
          user: { id: 'user-1', email: 'researcher@example.edu', username: 'researcher', emailVerified: true },
          oidc: {
            phase: 'authenticated',
            user: { displayName: 'Researcher', email: 'researcher@example.edu', emailVerified: true },
          },
        }
      },
    } as never)
    const snapWith = await (await f.get('snapshot')).json()
    expect(snapWith.account).toMatchObject({
      status: 'authenticated',
      apiConfigured: true,
      user: { id: 'user-1', email: 'researcher@example.edu' },
      oidc: { phase: 'authenticated', user: { email: 'researcher@example.edu' } },
    })
    expect(snapWith.account).not.toHaveProperty('providerId')

    // 3. When optional account service throws -> snapshot still returns 200 with offline_degraded account
    shouldFail = true
    const snapDegraded = await (await f.get('snapshot')).json()
    expect(snapDegraded.account).toMatchObject({
      status: 'offline_degraded',
      apiConfigured: true,
      degradedReason: 'upstream timeout',
    })
    expect(snapDegraded.account).not.toHaveProperty('providerId')
  } finally {
    await f.close()
  }
})