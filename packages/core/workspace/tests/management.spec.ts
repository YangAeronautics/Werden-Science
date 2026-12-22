import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

it('preserves archived scopes, files and identity while fencing stale clients and foreign bindings',async()=>{
  const root=mkdtempSync(join(tmpdir(),'werden-admin-'));let ctx=new Context()
  try {
    await ctx.plugin(workspace,{dataRoot:root}).await()
    const ws=ctx.werdenWorkspace, objects=ctx.werdenObjects
    expect(ws.evidence).not.toHaveProperty('db');expect(ws.paperCatalog).not.toHaveProperty('db')
    const t=ws.upsertTopic({id:'t',slug:'topic',title:'Topic',phase:'surveying',updatedAt:0},0)
    ws.upsertTopic({...t,id:'other',slug:'other'},0)
    const node=ws.upsertNode({id:'n',topicId:'t',kind:'idea',title:'Idea',artifactPaths:[],position:{x:0,y:0},status:'idle',updatedAt:0},0)
    ws.upsertNode({...node,id:'o',topicId:'other'},0)
    const edge=ws.upsertEdge({id:'e',fromNodeId:'n',toNodeId:'o',relation:'cites'},0)
    expect(edge.crossTopic).toBe(true)
    expect(()=>ws.archiveGraph('edge','e',0)).toThrow(expect.objectContaining({code:'VERSION_CONFLICT'}))
    ws.archiveGraph('edge','e',1);expect(ws.snapshot().edges).toEqual([]);expect(ws.snapshot('t',true).edges[0]?.archived).toBe(true)
    const supervisor={sessionId:'parent',topicId:'t',title:'topic supervisor',presetId:'werden-supervisor'}
    ws.bindSession(supervisor)
    const child={...supervisor,sessionId:'child',presetId:'werden-ideation',parentSessionId:'parent'}
    expect(()=>ws.bindSession({...child,topicId:'other'})).toThrow(expect.objectContaining({code:'INVALID_BINDING'}))
    ws.bindSession(child);expect(ws.renameBinding('child','First run',1).revision).toBe(2)
    expect(()=>ws.archiveBinding('child',1)).toThrow(expect.objectContaining({code:'VERSION_CONFLICT'}))
    ws.archiveBinding('parent',1);ws.bindSession({...supervisor,sessionId:'new-parent'})
    expect(ws.getBinding('parent')).toBeUndefined();expect(ws.getBinding('parent',true)?.state).toBe('archived')
    expect(()=>ws.bindSession(supervisor)).toThrow(expect.objectContaining({code:'SESSION_ALREADY_BOUND'}))
    const o=await objects.create('idea','t','n');await objects.writeDraft(o.id,'plan.md','abc',0);await objects.saveVersion(o.id,1)
    expect(()=>ws.reserveNodeObject('n','other','idea')).toThrow(expect.objectContaining({code:'OBJECT_BINDING_CONFLICT'}))
    expect(()=>ws.reserveNodeObject('n','t','survey')).toThrow(expect.objectContaining({code:'OBJECT_BINDING_CONFLICT'}))
    expect(await objects.inspect(o.id)).toMatchObject({id:o.id,nodeId:'n',topicId:'t',draftRevision:2,versions:[1],draftFiles:['plan.md'],assets:[]})
    expect(await objects.list('other')).toEqual([])
    expect(()=>ws.upsertTopic({...t,title:'stale'},0)).toThrow(expect.objectContaining({code:'VERSION_CONFLICT'}))
    ws.archiveGraph('topic','t',1)
    expect(ws.snapshot('t')).toEqual({topics:[],nodes:[],edges:[]});expect(ws.snapshot('t',true).nodes).toHaveLength(1)
    expect(ws.getBinding('child')).toBeUndefined();expect(ws.getBinding('child',true)?.title).toBe('First run')
    expect(await objects.list('t')).toEqual([]);expect(await objects.list('t',true)).toHaveLength(1)
    await expect(objects.writeDraft(o.id,'plan.md','mutated',2)).rejects.toMatchObject({code:'OBJECT_ARCHIVED'})
    await expect(objects.read(o.id,'plan.md',1)).resolves.toBe('abc')
    const p='werden-local';ws.reviseCustomPreset(p,{name:'First'},0);ws.reviseCustomPreset(p,{name:'Final'},1)
    expect(()=>ws.archiveCustomPreset(p,1)).toThrow(expect.objectContaining({code:'VERSION_CONFLICT'}))
    ws.archiveCustomPreset(p,2);expect(ws.listCustomPresets()).toEqual([])
    expect(()=>ws.reviseCustomPreset('werden-supervisor',{},0)).toThrow(expect.objectContaining({code:'INVALID_CUSTOM_ID'}))
    expect(()=>ws.reviseCustomPreset(p,{},3)).toThrow(expect.objectContaining({code:'PRESET_ARCHIVED'}))
    await ctx.fiber.dispose();expect(ctx.get('werdenObjects')).toBeUndefined();ctx=new Context();await ctx.plugin(workspace,{dataRoot:root}).await()
    expect(ctx.werdenWorkspace.listCustomPresets(true)[0]).toMatchObject({id:p,revision:3,archived:true,spec:{name:'Final'}})
    expect(ctx.werdenWorkspace.eventsSince(0).filter(e=>e.type==='preset-upserted').map(e=>e.payload.revision)).toEqual([1,2,3])
  } finally {await ctx.fiber.dispose();rmSync(root,{recursive:true,force:true})}
})

it('allows depth-bounded (<=2) domain coordinator subagent bindings and rejects cycles, depth-3, or non-subagent targets', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-subdelegation-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't', slug: 'topic', title: 'Topic', phase: 'ideating', updatedAt: 1 }, 0)
    const baseSpec = ws.agents.get('werden-ideation')!
    ws.agents.save({ ...baseSpec, id: 'domain-coord', name: '领域总控', kind: 'custom', mode: 'all' }, 0)
    ws.agents.save({ ...baseSpec, id: 'domain-explorer', name: '探索子分身', kind: 'custom', mode: 'subagent' }, 0)
    ws.agents.save({ ...baseSpec, id: 'domain-referee', name: '审稿子分身', kind: 'custom', mode: 'subagent' }, 0)

    ws.bindSession({ sessionId: 'sup', topicId: 't', presetId: 'werden-supervisor', title: '小准' })
    ws.bindSession({ sessionId: 'coord', topicId: 't', presetId: 'domain-coord', parentSessionId: 'sup', title: '领域总控' })
    // Depth 2: coordinator -> subagent-mode preset succeeds
    const exp = ws.bindSession({ sessionId: 'exp-1', topicId: 't', presetId: 'domain-explorer', parentSessionId: 'coord', title: '探索者' })
    expect(exp.parentSessionId).toBe('coord')
    // Non-subagent target from non-supervisor fails
    expect(() => ws.bindSession({ sessionId: 'bad-peer', topicId: 't', presetId: 'werden-experiment', parentSessionId: 'coord', title: '越权' })).toThrow(expect.objectContaining({ code: 'INVALID_BINDING' }))
    // Self-spawn cycle fails
    expect(() => ws.bindSession({ sessionId: 'bad-self', topicId: 't', presetId: 'domain-coord', parentSessionId: 'coord', title: '自环' })).toThrow(expect.objectContaining({ code: 'INVALID_BINDING' }))
    // Depth 3 (subagent -> another subagent) fails
    expect(() => ws.bindSession({ sessionId: 'bad-depth3', topicId: 't', presetId: 'domain-referee', parentSessionId: 'exp-1', title: '超深' })).toThrow(expect.objectContaining({ code: 'INVALID_BINDING' }))
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
