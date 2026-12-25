import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it, vi } from 'vitest'
import * as bridge from '../src/index.ts'

/** Real SQLite + filesystem object service; substitute only DSH transport and session controller. */
async function fixture(options: { activeDomains?: string[]; customPresetRegistration?: boolean } = {}) {
  const root=await mkdtemp(join(tmpdir(),'werden-management-')),ctx=new Context()
  await ctx.plugin(workspace,{dataRoot:root}).await()
  let handler:((req:IncomingMessage,res:ServerResponse)=>Promise<void>)|undefined
  // Node's fetch refuses "bad ports" (6000, 6665-6669, 10080, ...). Ephemeral ports can fall inside that range
  // on hosts with a wide dynamic range, so re-listen instead of turning a port-assignment coincidence into a flake.
  const blockedFetchPorts = new Set([6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080])
  let server = createServer((req,res)=>handler?void handler(req,res):res.writeHead(404).end())
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await new Promise<void>(ok=>server.listen(0,'127.0.0.1',ok))
    if (!blockedFetchPorts.has((server.address() as AddressInfo).port)) break
    await new Promise<void>(resolve=>server.close(()=>resolve()))
    server = createServer((req,res)=>handler?void handler(req,res):res.writeHead(404).end())
  }
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`
  type Route = {path:string;fetch(request:Request):Promise<Response>}
  const routes=new Map<string,Route>()
  const exactRoutes={register:(route:Route)=>{routes.set(route.path,route);return async()=>{routes.delete(route.path)}}}
  const call=(endpoint:string,data:unknown)=>{const method=`werden/${endpoint}`,path=`/api/${method}`;return routes.get(path)?.fetch(new Request(`http://localhost${path}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:'id',method,payload:data})})).then(async res=>(await res.json()).result)}
  const controller={prompt:vi.fn(),state:async()=>({running:false}),events:async()=>({records:[],hasMore:false})}
  const orchestration = {
    listDomains: () => (options.activeDomains ?? []).map(presetId => ({ presetId })),
    ...(options.customPresetRegistration ? { prepareCustomPreset: vi.fn() } : {}),
  }
  for(const [k,v] of Object.entries({webServer:{register:(r:{handler:typeof handler})=>{handler=r.handler;return ()=>{handler=undefined}}},connection:{fetch:exactRoutes,admit:(r:IncomingMessage)=>r.headers.cookie==='owner'?{peer:{principal:{kind:'owner'},signal:new AbortController().signal}}:{rejection:401}},sessionController:controller,werdenAgents:orchestration})) ctx.provide(k as never,v as never)
  let fiber=ctx.plugin(bridge);await fiber.await()
  const http=(method:string,path:string,data?:unknown,owner=true)=>fetch(base+path,{method,headers:{cookie:owner?'owner':'','content-type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})})
  const ok=async(method:string,path:string,data?:unknown)=>{const r=await http(method,path,data);const payload=await r.json();expect(r.status,JSON.stringify(payload)).toBe(200);return payload}
  return {ctx,http,ok,call,controller,stop:()=>fiber.dispose(),restart:async()=>{fiber=ctx.plugin(bridge);await fiber.await()},close:async()=>{try{await fiber.dispose();expect((await http('GET','topics')).status).toBe(404)}finally{await ctx.fiber.dispose();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(root,{recursive:true,force:true})}}}
}

it('replays real workspace changes across managed sessions, isolates topics and disposes pending work',async()=>{
  const f = await fixture()
  try {
    const ws = f.ctx.werdenWorkspace
    for (const id of ['alpha','beta']) ws.upsertTopic({id,slug:id,title:id,phase:'surveying',updatedAt:0},0)
    const supervisor = {sessionId:'first',topicId:'alpha',title:'one',presetId:'werden-supervisor'}
    ws.bindSession(supervisor)
    ws.appendEvent('agent-activity', {sessionId:'first',runId:'first-run',status:'completed',summary:'sensitive'})
    ws.appendEvent('session-delta',{sessionId:'first',text:'sensitive'})
    await vi.waitFor(()=>expect(ws.continuity.read('alpha').brief?.runs).toMatchObject([{id:'first-run'}]))
    ws.archiveBinding('first',1)
    ws.bindSession({...supervisor,sessionId:'second'})
    ws.appendEvent('agent-activity',{sessionId:'second',runId:'second-run',status:'failed'})
    ws.appendEvent('agent-activity',{sessionId:'ordinary',runId:'private',status:'completed'})
    const cut = ws.latestEventSeq()
    await vi.waitFor(()=>expect(ws.continuity.read('beta').checkpoint?.lastSeq).toBe(cut))
    const brief = ws.continuity.read('alpha').brief
    expect(brief?.runs.map(run=>run.id)).toEqual(['first-run','second-run'])
    expect(JSON.stringify(brief)).not.toMatch(/sensitive|private/)
    expect(ws.continuity.read('beta').brief?.runs).toEqual([])
    expect(ws.latestEventSeq()).toBe(cut)
    expect((await f.http('GET','topics/alpha/continuity/pending',undefined,false)).status).toBe(401)
    expect((await f.http('POST','topics/alpha/continuity/confirmations/no/resolve',{},false)).status).toBe(401)
    expect((await f.http('POST','topics/alpha/continuity/confirmations/no/resolve',{})).status).toBe(400)
    // A wake without a durable row must never become a projected fact.
    f.ctx.emit('werden-science/event',{seq:cut+1,type:'agent-activity',payload:{sessionId:'second',runId:'fake',status:'completed'}})
    await new Promise<void>(resolve=>setImmediate(resolve))
    expect(ws.continuity.read('alpha').brief?.briefId).toBe(brief?.briefId)
    ws.appendEvent('agent-activity',{sessionId:'second',runId:'queued',status:'running'})
    await f.stop()
    expect((await f.http('GET','topics/alpha/continuity/reviews')).status).toBe(404)
    ws.appendEvent('agent-activity',{sessionId:'second',runId:'queued',status:'completed'})
    await new Promise<void>(resolve=>setImmediate(resolve))
    expect(ws.continuity.read('alpha').checkpoint?.lastSeq).toBe(cut)
    await f.restart()
    await vi.waitFor(()=>expect(ws.continuity.read('alpha').checkpoint?.lastSeq).toBe(cut+2))
    expect(ws.continuity.read('alpha').brief?.runs.filter(r=>r.id==='queued')).toMatchObject([{status:'completed'}])
  } finally { await f.close() }
})

it('shares the owner team revision across HTTP and RPC and withdraws both on unload',async()=>{
  const f=await fixture()
  try {
    const payload={id:'werden-literature'}
    const member=await f.ok('POST','agents/get',payload)
    expect(await f.call('agents/get',payload)).toEqual({ok:true,value:member})
    expect((await f.http('POST','agents/list',[],true)).status).toBe(400)
    expect((await f.http('POST','agents/list',{},false)).status).toBe(401)
    expect(await f.call('agents/list',[])).toMatchObject({ok:false,error:{code:'INVALID_ARGS'}})
  } finally {await f.close()}
  expect(f.call('agents/list',{})).toBeUndefined()
})

it('keeps the persisted roster separate from native top-level presets on both projections', async () => {
  const f = await fixture({ activeDomains: ['werden-math', 'werden-math-explorer'], customPresetRegistration: true })
  try {
    const base = {
      kind: 'custom', runtime: 'dsh-native', mode: 'all', model: 'auto', tone: 2, skills: [], plugins: [],
      mcpServers: [], permissions: { default: 'ask', write_werden_dir: 'deny', mcp: 'ask', overrides: {} }, systemPrompt: '',
    }
    const save = (id: string, overrides: Record<string, unknown> = {}) =>
      f.ok('POST', 'agents/save', { expectedRevision: 0, spec: { ...base, id, name: id, role: id, ...overrides } })
    const top = await save('custom_top', { hierarchy: { parentAgentId: 'werden-supervisor' }, visibility: 'topbar' })
    const child = await save('custom_child', { hierarchy: { parentAgentId: top.id }, mode: 'subagent', visibility: 'roster-only' })
    const hidden = await save('custom_hidden', { visibility: 'roster-only' })
    const subagent = await save('custom_subagent', { mode: 'subagent' })
    const external = await save('custom_external', { runtime: 'codex' })
    const unavailable = await save('custom_unavailable', { plugins: ['werden-literature'] })
    const archived = await save('custom_archived')
    await f.ok('POST', 'agents/delete', { id: archived.id, expectedRevision: archived.revision })

    const roster = await f.ok('POST', 'agents/list', {})
    expect(roster).toEqual(expect.arrayContaining([top, child, hidden, subagent, external, unavailable]))
    expect(roster).toContainEqual(expect.objectContaining({
      id: top.id, hierarchy: { parentAgentId: 'werden-supervisor' }, visibility: 'topbar',
    }))
    expect(roster).toContainEqual(expect.objectContaining({
      id: child.id, hierarchy: { parentAgentId: top.id }, visibility: 'roster-only',
    }))
    expect(roster).toContainEqual(expect.objectContaining({
      id: 'werden-math-explorer', hierarchy: expect.objectContaining({ parentAgentId: 'werden-math' }),
    }))
    expect(await f.call('agents/list', {})).toEqual({ ok: true, value: roster })
    expect(roster).not.toContainEqual(expect.objectContaining({ id: archived.id }))
    expect(await f.ok('POST', 'agents/list', { includeArchived: true })).toContainEqual(
      expect.objectContaining({ id: archived.id, archived: true }),
    )

    const presets = await f.ok('GET', 'presets') as Array<{ id: string; enabled: boolean }>
    expect((await f.ok('GET', 'snapshot')).presets).toEqual(presets)
    expect(presets.filter(row => row.id === top.id)).toEqual([expect.objectContaining({ enabled: true })])
    expect(presets).toContainEqual(expect.objectContaining({ id: unavailable.id, enabled: false }))
    expect(presets).toContainEqual(expect.objectContaining({ id: 'werden-math', enabled: true }))
    for (const id of [child.id, hidden.id, subagent.id, external.id, archived.id, 'werden-math-explorer', 'werden-math-referee']) {
      expect(presets.map(row => row.id)).not.toContain(id)
    }
  } finally { await f.close() }
})

it('keeps workspace runtime and hierarchy guards authoritative over both team transports and legacy writes', async () => {
  const f = await fixture()
  try {
    const before = await f.ok('POST', 'agents/get', { id: 'werden-math' })
    const forged = { expectedRevision: before.revision, spec: { ...before, runtime: 'codex' } }
    const rejected = await f.http('POST', 'agents/save', forged)
    expect(rejected.status).toBe(400)
    expect(await rejected.json()).toMatchObject({ code: 'INVALID_AGENT_SPEC' })
    expect(await f.call('agents/save', forged)).toMatchObject({ ok: false, error: { code: 'INVALID_AGENT_SPEC' } })
    expect(await f.ok('POST', 'agents/get', { id: before.id })).toEqual(before)

    const id = 'werden-legacy-parent'
    const parent = await f.ok('POST', 'presets', { id, spec: { name: 'Parent' } })
    const childId = 'werden-legacy-child'
    const child = await f.ok('POST', 'presets', { id: childId, spec: { name: 'Child' } })
    const childSpec = await f.ok('POST', 'agents/get', { id: childId })
    const attached = await f.ok('POST', 'agents/save', { expectedRevision: child.revision, spec: {
      ...childSpec, hierarchy: { parentAgentId: id }, mode: 'subagent', visibility: 'roster-only',
    } })
    await f.ok('PATCH', `presets/${childId}`, { expectedRevision: attached.revision, spec: { name: 'Edited child' } })
    expect(await f.ok('POST', 'agents/get', { id: childId })).toMatchObject({
      name: 'Edited child', hierarchy: { parentAgentId: id }, mode: 'subagent', visibility: 'roster-only',
    })
    const archive = await f.http('DELETE', `presets/${id}`, { expectedRevision: parent.revision })
    expect(archive.status).toBe(409)
    expect(await archive.json()).toMatchObject({ code: 'HAS_ACTIVE_CHILDREN' })
    expect(await f.call('agents/delete', { id, expectedRevision: parent.revision })).toMatchObject({
      ok: false, error: { code: 'HAS_ACTIVE_CHILDREN' },
    })
    expect(await f.ok('POST', 'agents/get', { id })).toMatchObject({ revision: parent.revision, archived: false })
  } finally { await f.close() }
})

it('projects Object edges and mutates canvas placements only through the owner boundary', async () => {
  const f = await fixture()
  try {
    const a = await f.ok('POST', 'topics', { title: 'A' }), b = await f.ok('POST', 'topics', { title: 'B' })
    const idea = await f.ok('POST', 'objects', { kind: 'idea', topicId: a.id, title: 'Idea' })
    const data = await f.ok('POST', 'objects', { kind: 'dataset', topicId: b.id, title: 'Dataset' })
    await f.ok('POST', 'edges', { fromObjectId: idea.id, toObjectId: data.id, topicId: b.id, relation: 'inspires' })
    expect(await f.ok('GET', `snapshot?topicId=${b.id}`)).toMatchObject({ ghostObjects: [{ objectId: idea.id }] })
    const path = `placements/${b.id}/${idea.id}`
    expect((await f.http('POST', path, {}, false)).status).toBe(401)
    const placement = await f.ok('POST', path, { position: { x: 9, y: 2 } })
    expect(await f.ok('PATCH', path, { position: { x: 14, y: 2 }, expectedRevision: placement.revision })).toMatchObject({ x: 14 })
    expect((await f.http('PATCH', path, { position: { x: 20, y: 3 }, expectedRevision: placement.revision })).status).toBe(409)
    expect(await f.ok('GET', `snapshot?topicId=${b.id}`)).toMatchObject({ ghostObjects: [] })
    expect(await f.ok('POST', `topics/${b.id}/export`, {})).toMatchObject({ files: ['00-课题总览.md'] })
  } finally { await f.close() }
})

it('owner CRUD uses real graph revisions and preserves archived edge, node and topic history',async()=>{
  const f=await fixture();try{
    expect((await f.http('POST','topics',{title:'untrusted'},false)).status).toBe(401)
    const topic=await f.ok('POST','topics',{title:'Research'}),t=`topics/${topic.id}`
    const updated=await f.ok('PATCH',t,{expectedRevision:topic.revision,title:'Evidence'});expect(updated.title).toBe('Evidence');expect((await f.http('PATCH',t,{expectedRevision:topic.revision,title:'stale'})).status).toBe(409)
    const a=await f.ok('POST','nodes',{topicId:topic.id,kind:'idea',title:'A'}),b=await f.ok('POST','nodes',{topicId:topic.id,kind:'literature',title:'B'})
    const moved=await f.ok('PATCH',`nodes/${a.id}`,{expectedRevision:a.revision,position:{x:1,y:2}});expect(moved.position).toEqual({x:1,y:2})
    const edge=await f.ok('POST','edges',{fromNodeId:a.id,toNodeId:b.id,relation:'cites'}),e=`edges/${edge.id}`
    const edited=await f.ok('PATCH',e,{expectedRevision:edge.revision,relation:'questions'});expect(edited.relation).toBe('questions')
    for(const [path,row] of [[e,edited],[`nodes/${a.id}`,moved],[`nodes/${b.id}`,b],[t,updated]] as const){await f.ok('DELETE',path,{expectedRevision:row.revision});expect((await f.http('GET',path)).status).toBe(404);expect(await f.ok('GET',`${path}?includeArchived=true`)).toMatchObject({id:row.id})}
  }finally{await f.close()}
})
it('checks object kind and revision at the write boundary; survey cannot author, freeze or roll back via generic routes',async()=>{
  const f=await fixture();try{
    const t=await f.ok('POST','topics',{title:'Objects'}),survey=await f.ok('POST','objects',{kind:'survey',topicId:t.id})
    for(const action of ['draft','versions','rollback']){const r=await f.http('POST',`objects/${survey.id}/${action}`,{text:'uncited',expectedRevision:0,version:1,kind:'idea'});expect(r.status).toBe(403);expect(await r.json()).toMatchObject({code:'SURVEY_AUDIT_REQUIRED'})}
    expect(await f.ok('GET',`objects/${survey.id}`)).toMatchObject({draftRevision:0,currentVersion:0})
    const o=await f.ok('POST','objects',{kind:'idea',topicId:t.id}),path=`objects/${o.id}`
    expect((await f.http('POST',`${path}/draft`,{text:'bad',expectedRevision:0,name:'report.md'})).status).toBe(400)
    const d=await f.ok('POST',`${path}/draft`,{text:'notes',expectedRevision:0});expect(await f.ok('GET',`${path}/draft`)).toMatchObject({text:'notes'})
    expect((await f.http('POST',`${path}/versions`,{expectedRevision:0})).status).toBe(409)
    const v=await f.ok('POST',`${path}/versions`,{expectedRevision:d.draftRevision}),r=await f.ok('POST',`${path}/rollback`,{expectedRevision:v.draftRevision,version:1});expect(r.currentVersion).toBe(2)
    await f.ok('DELETE',path,{expectedRevision:r.draftRevision});expect(await f.ok('GET',`${path}`)).toMatchObject({status:'archived',currentVersion:2});expect((await f.ok('GET',`objects?topicId=${t.id}`)).map((i:{id:string})=>i.id)).not.toContain(o.id)
  }finally{await f.close()}
})
it('admit, authorize and recheck versions for one owner detail; no unscoped inspect or path fallback', async () => {
  const f = await fixture()
  try {
    const a = await f.ok('POST', 'topics', { title: 'A' }), b = await f.ok('POST', 'topics', { title: 'B' })
    const { id } = await f.ok('POST', 'objects', { topicId: a.id, kind: 'idea', title: 'Mechanism' })
    const base = `objects/${id}/detail`, path = `${base}?topicId=${a.id}&kind=idea`, shared = `${base}?topicId=${b.id}&kind=idea`
    const freeze = { action: 'freeze', expectedRevision: 1 }
    expect((await f.http('GET', path, undefined, false)).status).toBe(401)
    expect((await f.http('POST', path, freeze, false)).status).toBe(401)
    expect((await f.http('PATCH', path, freeze)).status).toBe(405)
    for (const invalid of [base, `${base}?kind=idea`, `${base}?topicId=${a.id}`, `${path}&kind=idea`, `${path}&path=../elsewhere`,
      `${path}&includeArchived=true`, `${path}&version=0`, `${path}&version=2.1`, `${path}&version=0x1`, `${path}&version=9007199254740992`]) {
      expect((await f.http('GET', invalid)).status).toBe(400)
    }
    for (const invalid of [{}, { action: 'freeze' }, { ...freeze, filename: 'data.csv' }, { ...freeze, action: 'delete' },
      { ...freeze, expectedRevision: '1' }, { ...freeze, action: 'rollback', version: 0 }]) {
      expect((await f.http('POST', path, invalid)).status).toBe(400)
    }
    expect((await f.http('POST', `${path}&version=1`, freeze)).status).toBe(400)
    expect((await f.http('GET', `${base}?topicId=${a.id}&kind=dataset`)).status).toBe(404)
    expect(await f.ok('GET', path)).toMatchObject({ title: 'Mechanism', objectId: id, topicId: a.id, role: 'primary',
      source: 'empty', version: 0, files: [], anchors: [], capabilities: { freeze: false, rollback: false } })
    expect((await f.http('POST', path, { ...freeze, expectedRevision: 0 })).status).toBe(403)
    const other = await f.ok('POST', 'objects', { topicId: b.id, kind: 'dataset' })
    await f.ok('POST', 'edges', { topicId: b.id, fromObjectId: id, toObjectId: other.id, relation: 'cites' })
    expect(await f.ok('GET', `snapshot?topicId=${b.id}`)).toMatchObject({ ghostObjects: [{ objectId: id }] })
    await f.ok('POST', `objects/${id}/draft`, { text: 'draft A', expectedRevision: 0 })
    expect((await f.http('GET', shared)).status).toBe(404)
    expect((await f.http('POST', shared, freeze)).status).toBe(404)
    await f.ok('POST', `placements/${b.id}/${id}`, {})
    expect(await f.ok('GET', shared)).toMatchObject({ role: 'shared', sharedTopicCount: 2, capabilities: { freeze: false, rollback: false } })
    expect((await f.http('POST', shared, freeze)).status).toBe(403)
    expect(await f.ok('GET', path)).toMatchObject({ source: 'draft', sharedTopicCount: 2, capabilities: { freeze: true, rollback: false },
      primary: { name: 'notes.md', format: 'markdown' }, files: [{ text: 'draft A' }] })
    expect(await f.ok('POST', path, freeze)).toEqual({ objectId: id, draftRevision: 2, currentVersion: 1 })
    expect((await f.http('POST', path, freeze)).status).toBe(409)
    await f.ok('POST', `objects/${id}/draft`, { text: 'draft B', expectedRevision: 2 })
    const history = await f.ok('GET', `${path}&version=1`)
    expect(history).toMatchObject({ source: 'version', version: 1, versions: [1], draftRevision: 3, files: [{ text: 'draft A' }],
      capabilities: { freeze: false, rollback: true } })
    expect(JSON.stringify(history)).not.toContain('draft B')
    expect((await f.http('GET', `${path}&version=2`)).status).toBe(404)
    const rollback = { action: 'rollback', version: 1, expectedRevision: 3 }
    expect((await f.http('POST', shared, rollback)).status).toBe(403)
    expect(await f.ok('POST', path, rollback)).toEqual({ objectId: id, draftRevision: 4, currentVersion: 2 })
    expect((await f.http('POST', path, rollback)).status).toBe(409)
    expect(await f.ok('GET', `${path}&version=2`)).toMatchObject({ files: [{ text: 'draft A' }], versions: [1, 2] })
    await f.ok('DELETE', `objects/${id}`, { expectedRevision: 4 })
    expect((await f.http('GET', path)).status).toBe(404)
    expect((await f.http('POST', path, { ...freeze, expectedRevision: 4 })).status).toBe(404)
  } finally { await f.close() }
})

it('keeps unpublished reports and dedicated studio actions outside the generic detail writer', async () => {
  const f = await fixture()
  try {
    const topic = await f.ok('POST', 'topics', { title: 'Scoped' })
    for (const kind of ['survey', 'figure']) {
      const { id } = await f.ok('POST', 'objects', { topicId: topic.id, kind })
      const path = `objects/${id}/detail?topicId=${topic.id}&kind=${kind}`
      await f.ctx.werdenObjects.writeDraft(id, kind === 'survey' ? 'card.md' : 'plot.py', 'private', 0)
      if (kind === 'survey') {
        await f.ctx.werdenObjects.writeDraft(id, 'report.md', 'unaudited-report-secret', 1)
      }
      const value = await f.ok('GET', path)
      expect(value.capabilities).toMatchObject({ freeze: false, rollback: false })
      if (kind === 'survey') {
        // Scheme B: primary topic sees unaudited working draft (card.md/survey.json), NEVER unaudited report.md.
        expect(value).toMatchObject({ source: 'draft', version: 0, surveyAuditState: 'unaudited_working' })
        expect(JSON.stringify(value)).not.toContain('unaudited-report-secret')
        expect(value.files.map((row: { name: string }) => row.name)).toEqual(['card.md'])
        // Shared topic must neither see working draft by default nor be allowed stage=working.
        const shared = await f.ok('POST', 'topics', { title: 'Shared Consumer' })
        await f.ok('POST', `placements/${shared.id}/${id}`, {})
        const sharedDefault = await f.ok('GET', `objects/${id}/detail?topicId=${shared.id}&kind=survey`)
        expect(sharedDefault).toMatchObject({ source: 'empty', files: [], version: 0, surveyAuditState: 'none' })
        expect(JSON.stringify(sharedDefault)).not.toContain('private')
        const sharedWorking = await f.http('GET', `objects/${id}/detail?topicId=${shared.id}&kind=survey&stage=working`)
        expect(sharedWorking.status).toBe(403)
        expect(await sharedWorking.json()).toMatchObject({ code: 'OBJECT_READ_ONLY' })
      } else expect(value.capabilities.studioFreeze).toBe(true)
      const rev = kind === 'survey' ? 2 : 1
      for (const payload of [{ action: 'freeze' }, { action: 'rollback', version: 1 }]) {
        const response = await f.http('POST', path, { ...payload, expectedRevision: rev })
        expect(response.status).toBe(403)
        expect(await response.json()).toMatchObject({ code: kind === 'survey' ? 'SURVEY_AUDIT_REQUIRED' : 'OBJECT_DOMAIN_TOOL_REQUIRED' })
      }
      expect((await f.ctx.werdenObjects.inspect(id)).currentVersion).toBe(0)
    }
  } finally { await f.close() }
})

it('does not allow an ordinary API owner or a disabled domain to publish experiment layouts', async () => {
  const f = await fixture()
  try {
    const topic = await f.ok('POST', 'topics', { title: 'Restricted experiments' })
    const { id } = await f.ok('POST', 'objects', { topicId: topic.id, kind: 'experiment' })
    const path = `objects/${id}/report-layout?topicId=${topic.id}`
    expect((await f.http('POST', path, {}, false)).status).toBe(401)
    expect((await f.http('POST', path, { confirmedByUser: true })).status).toBe(403)
    const { manage } = await import('../src/management.ts')
    const ws = f.ctx.werdenWorkspace, store = f.ctx.werdenObjects
    await expect(manage(ws, store, `objects/${id}/report-layout`, 'POST', new URLSearchParams({ topicId: topic.id }),
      async () => ({}), new AbortController().signal, f.ctx)).rejects.toMatchObject({ code: 'REPORT_UNAVAILABLE' })
    expect((await store.inspect(id)).draftRevision).toBe(0)
  } finally { await f.close() }
})

it('issues bounded previews for one active snapshot, not guessed filenames, hashes, versions or other placements', async () => {
  const f = await fixture()
  try {
    const topic = await f.ok('POST', 'topics', { title: 'Files' }), shared = await f.ok('POST', 'topics', { title: 'Other' })
    const { id } = await f.ok('POST', 'objects', { topicId: topic.id, kind: 'manuscript' })
    for (let n = 0; n < 10; n++) await f.ctx.werdenObjects.writeDraft(id, `sections/${n}.md`, `section ${n}`, n)
    await f.ctx.werdenObjects.saveVersion(id, 10)
    f.ctx.werdenWorkspace.shareObject(shared.id, id)
    const detail = `objects/${id}/detail?topicId=${topic.id}&kind=manuscript`
    const root = `objects/${id}/preview?topicId=${topic.id}&kind=manuscript`
    const reading = await f.ok('GET', detail)
    expect(reading.files).toHaveLength(8)
    expect(reading.fileIndex).toHaveLength(10)
    const late = reading.fileIndex[9]
    expect(late).toMatchObject({ name: 'sections/9.md', state: 'available' })
    const path = `${root}&snapshotKey=${reading.snapshotKey}&fileId=${late.fileId}`
    expect(await f.ok('GET', path)).toMatchObject({ fileId: late.fileId, name: late.name, text: 'section 9', sha256: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect((await f.http('GET', path, undefined, false)).status).toBe(401)
    expect((await f.http('GET', `${path}&version=1`)).status).toBe(409)
    expect((await f.http('GET', `${path}&path=../other`)).status).toBe(400)
    expect((await f.http('GET', path.replace(late.fileId, 'sections/9.md'))).status).toBe(400)
    expect((await f.http('GET', path.replace(late.fileId, reading.files[0].sha256))).status).toBe(404)
    expect((await f.http('GET', path.replace(topic.id, shared.id))).status).toBe(409)
    await f.ctx.werdenObjects.writeDraft(id, late.name, 'replacement', 11)
    expect((await f.http('GET', path)).status).toBe(409)
    const old = await f.ok('GET', `${detail}&version=1`)
    const oldPath = `${root}&snapshotKey=${old.snapshotKey}&fileId=${old.fileIndex[9].fileId}&version=1`
    expect(await f.ok('GET', oldPath)).toMatchObject({ text: 'section 9' })
    f.ctx.werdenWorkspace.removeTopicObject(topic.id, id, 1)
    expect((await f.http('GET', oldPath)).status).toBe(404)
    for (const action of ['draft', 'versions', 'rollback']) {
      const payload = action === 'draft' ? { text: 'overwrite' } : action === 'rollback' ? { version: 1 } : {}
      const out = await f.http('POST', `objects/${id}/${action}?topicId=${shared.id}`, { ...payload, expectedRevision: 12 })
      expect(out.status).toBe(403)
    }
    expect((await f.http('DELETE', `objects/${id}?topicId=${shared.id}`, { expectedRevision: 12 })).status).toBe(403)
    expect((await f.http('DELETE', `objects/${id}`, { expectedRevision: 12 })).status).toBe(403)
    expect((await f.ctx.werdenObjects.inspect(id)).draftRevision).toBe(12)
  } finally { await f.close() }
})

it('limits preset declarations and session administration to managed active records',async()=>{
  const f=await fixture();try{
    const key='werden-custom',spec={name:'My preset'};expect((await f.http('POST','presets',{id:key,spec:{...spec,plugins:['foreign']}})).status).toBe(400)
    expect((await f.http('DELETE','presets/werden-supervisor',{expectedRevision:0})).status).toBe(403)
    const p=await f.ok('POST','presets',{id:key,spec})
    expect(await f.ok('GET','presets')).toContainEqual(expect.objectContaining({id:key,title:'My preset',enabled:false}))
    const p2=await f.ok('PATCH',`presets/${key}`,{expectedRevision:p.revision,spec:{name:'V2'}});await f.ok('DELETE',`presets/${key}`,{expectedRevision:p2.revision});expect(await f.ok('GET',`presets/${key}?includeArchived=true`)).toMatchObject({spec:{name:'V2'}})
    expect(await f.ok('GET','presets')).not.toContainEqual(expect.objectContaining({id:key}))
    expect(await f.ok('GET','presets?includeArchived=true')).toContainEqual(expect.objectContaining({id:key,title:'V2',enabled:false,archived:true}))
    const topic = await f.ok('POST', 'topics', { title: 'Session scope' })
    expect((await f.http('POST','sessions',{presetId:key})).status).toBe(400)
    expect((await f.http('POST','sessions',{presetId:key,topicId:topic.id})).status).toBe(409)
    const binding=f.ctx.werdenWorkspace.bindSession({sessionId:'bound',topicId:topic.id,title:'Topic session',presetId:'werden-supervisor'})
    const specialist=f.ctx.werdenWorkspace.bindSession({sessionId:'spec-bound',topicId:topic.id,title:'Specialist session',presetId:'werden-literature'})
    expect((await f.http('PATCH','sessions/foreign',{title:'bad',expectedRevision:0})).status).toBe(404)
    const b=await f.ok('PATCH','sessions/bound',{expectedRevision:'revision' in binding?binding.revision:0,title:'New'})
    expect((await f.http('DELETE','sessions/bound',{expectedRevision:b.revision})).status).toBe(403)
    const sb=await f.ok('PATCH','sessions/spec-bound',{expectedRevision:'revision' in specialist?specialist.revision:0,title:'Spec New'})
    await f.ok('DELETE','sessions/spec-bound',{expectedRevision:sb.revision})
    expect(await f.ok('GET','sessions/spec-bound?includeArchived=true')).toMatchObject({binding:{title:'Spec New',state:'archived'}})
    const presets = (await f.ok('GET', 'presets')) as Array<{ id: string; title: string; enabled: boolean }>
    expect(presets.find(item => item.id === 'werden-math')).toMatchObject({ id: 'werden-math', title: '数学研究分身', enabled: false })
    expect(presets.some(item => item.id === 'werden-math-explorer' || item.id === 'werden-math-referee')).toBe(false)
    for (const id of ['werden-experiment', 'werden-figures', 'werden-ideation']) {
      expect(presets.find(item => item.id === id)).toMatchObject({ enabled: true })
    }
    expect((await f.http('POST','sessions/spec-bound/prompt?includeArchived=true',{text:'not allowed'})).status).toBe(404);expect(f.controller.prompt).not.toHaveBeenCalled()
  }finally{await f.close()}
})
