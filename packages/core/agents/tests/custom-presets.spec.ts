import { expect,it,vi } from 'vitest'
import { installCustomPresets } from '../src/custom-presets.ts'
import { nativePresetId,type Orchestrator } from '../src/orchestrator.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { AgentRevision } from '@werden-science/dsh-contracts'

it('registers archived identities for cold resume, shares concurrent loads and releases declarations',async()=>{
  const old={id:'werden-reviewer',role:'复核',name:'审核',runtime:'dsh-native'} as AgentRevision
  let selected!:(id:string,preset:string)=>void,dispose!:()=>Promise<void>
  const release=vi.fn(async()=>{}),select=vi.fn(async()=>''),register=vi.fn(async()=>release)
  const ctx={get:(key:string)=>key==='agentPresets'?{register,select,resolve:async()=>({})}:{get:(id:string)=>({id})},on:(_event:string,fn:typeof selected)=>{selected=fn},effect:(init:()=>typeof dispose)=>{dispose=init()}}
  const service={pinned:()=>old,ws:{agents:{list:()=>[]},listBindings:()=>[{state:'active'}],getBinding:(id:string)=>id==='bound'?{presetId:old.id}:undefined}} as unknown as Orchestrator
  await installCustomPresets(ctx as unknown as Context,service)
  expect(register).toHaveBeenCalledWith({id:old.id,name:old.name,description:old.role,plugins:[{id:'tool-skill',name:'@deepseek-ai/dsh-tool-skill',config:{catalogDescriptionMaxLength:1200}},{id:'tool-todo',name:'@deepseek-ai/dsh-tool-todo',config:{allowParallelInProgress:true}}]})
  selected('ordinary','standard');selected('bound',old.id);expect(select).not.toHaveBeenCalled();selected('bound','standard');expect(select).toHaveBeenCalledWith({id:'bound'},old.id)
  const custom={...old,id:'standard'}
  await Promise.all([service.prepareCustomPreset!(custom),service.prepareCustomPreset!({...custom,revision:2})]);expect(register).toHaveBeenCalledTimes(2)
  expect(nativePresetId('standard')).toMatch(/^werden-hub-id-/);expect(nativePresetId('abc_def')).not.toBe(nativePresetId('abc-def'))
  await dispose();expect(release).toHaveBeenCalledTimes(2);expect(service.prepareCustomPreset).toBeUndefined()
})

it('rehydrates saved custom presets with the DSH 0.3 tool-todo config without touching stored data',async()=>{
  const saved={id:'werden-reviewer',role:'复核',name:'审核',runtime:'dsh-native',revision:3} as AgentRevision
  const events:Array<{type:string;payload:unknown}>=[];const release=vi.fn(async()=>{})
  const register=vi.fn(async(def:{plugins:Array<{id?:string;config?:{allowParallelInProgress?:unknown}}>})=>{
    const todo=def.plugins.find(p=>p.id==='tool-todo')
    if(typeof todo?.config?.allowParallelInProgress!=='boolean') throw new Error('tool-todo: allowParallelInProgress is required')
    return release
  })
  const resolve=vi.fn(async()=>({}));let dispose:()=>Promise<void>=async()=>{}
  const ctx={get:(key:string)=>key==='agentPresets'?{register,select:vi.fn(),resolve}:undefined,on:()=>{},effect:(init:()=>typeof dispose)=>{dispose=init()}}
  const service={pinned:()=>saved,ws:{agents:{list:()=>[saved]},listBindings:()=>[],getBinding:()=>undefined,appendEvent:(type:string,payload:unknown)=>events.push({type,payload})}} as unknown as Orchestrator
  await installCustomPresets(ctx as unknown as Context,service)
  expect(register).toHaveBeenCalledWith({id:saved.id,name:saved.name,description:saved.role,plugins:[
    {id:'tool-skill',name:'@deepseek-ai/dsh-tool-skill',config:{catalogDescriptionMaxLength:1200}},
    {id:'tool-todo',name:'@deepseek-ai/dsh-tool-todo',config:{allowParallelInProgress:true}},
  ]})
  expect(resolve).toHaveBeenCalledWith(nativePresetId(saved.id));expect(events).toEqual([])
  await dispose();expect(release).toHaveBeenCalledTimes(1)
})
