import { expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { AgentRevision } from '@werden-science/dsh-contracts'
import type { Orchestrator } from '../src/orchestrator.ts'
import { decorate, isReadOnlyTool, revisionPolicy } from '../src/decorate.ts'
import { rolePermitsTool } from '../src/role-tools.ts'
import { builtinSpecs } from '../../workspace/src/agent-spec.ts'

const asks = ['werden_survey_confirm_gap','werden_experiment_propose_report','werden_object_freeze','werden_figure_freeze','werden_object_rollback','werden_idea_commit_winners','werden_idea_confirm_criteria','werden_experiment_lock_protocol','werden_manuscript_resolve_meaning_diffs','werden_manuscript_rebuttal_spawn']
const reads = ['werden_object_list','werden_object_inspect','werden_object_read_file']
const specFor = (id: string): AgentRevision => ({...builtinSpecs.find(s=>s.id===id)!, revision:1, updatedAt:'', archived:false, isModified:false})

it('routes default milestone approvals through the native scoped waterfall and never asks for draft creation', async () => {
  type Call = {name:string; arguments: Record<string, unknown>}
  type Decision = {kind:'allow'|'deny'|'ask'|'cancel'; reason?:string}
  let gate!: (c:Call, next:()=>Promise<Decision>)=>Promise<Decision>
  let guard!: (c:Call)=>string|undefined
  let dispose!: ()=>void
  const names = new Set<string>(), spec = specFor('werden-supervisor')
  const binding = {sessionId:'s', topicId:'t', state:'active', presetId:spec.id, agentRevision:1}
  const agent = {id:'s', ctx:{
    on: (_:string, fn:typeof gate)=>{gate=fn; return ()=>{}},
    tools:{register:(t:{name:string})=>{names.add(t.name); return ()=>names.delete(t.name)},guard:(fn:typeof guard)=>{guard=fn;return ()=>{}}},
    systemPrompt:{section:()=>()=>{},context:()=>()=>{}},get:()=>undefined,
  }}
  const ctx = {on:()=>{},emit:()=>{}, get:()=>({list:()=>[agent]}),effect:(init:()=>typeof dispose)=>{dispose=init()}}
  const service = {ws:{getBinding:()=>binding,agents:{get:()=>spec}},pinned:()=>spec,canCoordinate:()=>false,domainFor:()=>({tools:[],skills:[]}),onDomainsChanged:()=>()=>{}}
  decorate(ctx as unknown as Context,service as unknown as Orchestrator)
  try {
    expect([...names].filter(n=>n.startsWith('werden_object_'))).toHaveLength(8)
    for (const name of asks) {
      const c = {name,arguments:{objectId:'target'}}
      expect(guard(c)).toContain('TOOL_PERMISSION_ASK')
      expect(await gate(c,async()=>({kind:'deny'}))).toEqual({kind:'deny'})
      expect(await gate(c,async()=>({kind:'allow'}))).toMatchObject({kind:'ask',reason:expect.stringContaining('target')})
      expect(guard(c)).toBeUndefined()
      expect(guard(c)).toContain('TOOL_PERMISSION_ASK')
    }
    const create={name:'werden_object_create',arguments:{}}
    expect(await gate(create,async()=>({kind:'allow'}))).toEqual({kind:'allow'})
    expect(guard(create)).toBeUndefined()
  } finally { dispose(); expect(names.size).toBe(0) }
})

it('does not confer review authority via overrides, an attached reviewer plugin or an unknown read-like suffix', () => {
  const producer=specFor('werden-ideation'), auditor=specFor('werden-audit-referee'), judge=specFor('werden-ideation-referee')
  const legacy = {...producer, permissions:{...producer.permissions,overrides:{}}}
  expect(revisionPolicy(legacy,'werden_object_freeze',{})).toBe('ask')
  expect(revisionPolicy({...legacy, permissions:{...legacy.permissions, overrides:{werden_object_freeze:'allow'}}},'werden_object_freeze',{})).toBe('allow')
  expect(revisionPolicy(producer,'werden_idea_referee_submit',{})).toBe('deny')
  expect(revisionPolicy(auditor,'werden_idea_referee_submit',{})).toBe('deny')
  expect(revisionPolicy(judge,'werden_idea_referee_submit',{})).toBe('allow')
  for (const name of ['write','terminal_send']) {
    expect(revisionPolicy({...judge, permissions:{...judge.permissions,overrides:{[name]:'allow'}}},name,{})).toBe('ask')
  }
  for (const name of ['werden_object_write_file','werden_figure_record_audit','werden_idea_commit_winners']) {
    expect(revisionPolicy({...judge, permissions:{...judge.permissions,overrides:{[name]:'allow'}}},name,{})).toBe('deny')
  }
  expect([...reads,'werden_manuscript_check_evidence_map','werden_text_recall'].every(isReadOnlyTool)).toBe(true)
  expect(isReadOnlyTool('werden_object_delete_list')).toBe(false)
  expect(isReadOnlyTool('werden_figure_record_audit')).toBe(false)
})

it('asks a reviewer before any non-read capability while keeping reads and its signature tool', () => {
  const auditor = specFor('werden-audit-referee'), producer = specFor('werden-ideation')
  expect(revisionPolicy(auditor, 'read', {})).toBe('allow')
  expect(revisionPolicy(auditor, 'working_directory', {})).toBe('allow')
  expect(revisionPolicy(auditor, 'working_directory', { path: '/tmp' })).toBe('ask')
  expect(revisionPolicy(auditor, 'werden_report_to_supervisor', { status: 'done' })).toBe('allow')
  expect(revisionPolicy(auditor, 'werden_paper_search_external', {})).toBe('allow')
  expect(revisionPolicy(auditor, 'werden_audit_submit_report', {})).toBe('allow')
  expect(revisionPolicy(auditor, 'web_search', {})).toBe('ask')
  expect(revisionPolicy(auditor, 'terminal_send', {})).toBe('ask')
  expect(revisionPolicy(producer, 'web_search', {})).toBe('allow')
})

it('permits native session milestones without overriding explicit restrictions', () => {
  for (const {id} of builtinSpecs) {
    const spec = specFor(id)
    expect(revisionPolicy(spec, 'todo_write', {})).toBe('allow')
    expect(revisionPolicy({...spec, permissions: {...spec.permissions, overrides: {todo_write: 'deny'}}}, 'todo_write', {})).toBe('deny')
  }
  expect(isReadOnlyTool('todo_write')).toBe(false)
  const mathReferee = specFor('werden-math-referee')
  expect(rolePermitsTool(mathReferee, 'werden_object_read_file')).toBe(true)
  expect(rolePermitsTool(mathReferee, 'werden_object_write_file')).toBe(false)
})
