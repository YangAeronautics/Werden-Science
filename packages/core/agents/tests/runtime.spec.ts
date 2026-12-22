import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { PassThrough, Readable } from 'node:stream'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { ClaudeCodeAdapter, CodexCliAdapter, DshNativeAdapter, RunProtocol, type RuntimeProcessSpec, type RuntimeProcess } from '../src/runtime/index.ts'

const root=mkdtempSync(join(tmpdir(),'werden-runtime-')),id=randomUUID(),object=join(root,id)
mkdirSync(object)
afterAll(()=>rmSync(root,{recursive:true,force:true}))
const claudeSuccess={type:'result',subtype:'success',is_error:false,result:'均值 6',usage:{input_tokens:12,output_tokens:3}}
const codexSuccess=[{type:'item.completed',item:{type:'agent_message',text:'均值 6'}},{type:'turn.completed',usage:{input_tokens:12,output_tokens:3}}]
function fixture(which:'claude'|'codex', handler?:(s:RuntimeProcessSpec)=>RuntimeProcess) {
  const spawn=vi.fn((s:RuntimeProcessSpec):RuntimeProcess=>{
    const argv=s.argv
    if(handler && !argv.includes('--version') && !argv.includes('status'))return handler(s)
    const output=argv.includes('sandbox')?'werden-object-scope-ok':argv.includes('--version')?(which==='claude'?'2.1.337 (Claude Code)':'codex-cli 0.163.0'):argv.includes('status')?(which==='claude'?' {"loggedIn":true}':'Logged in using ChatGPT'):(which==='claude'?[claudeSuccess]:codexSuccess).map(x=>JSON.stringify(x)).join('\n')
    const buf=Buffer.from(output); const offset=buf.indexOf(Buffer.from('均'))+1
    return {stdout:Readable.from([buf.subarray(0,offset),buf.subarray(offset)]),stderr:Readable.from([]),done:Promise.resolve({exitCode:0,signal:null}),terminate:vi.fn(),waitForExit:async()=>true}
  })
  const options={sandbox:{confine:async(argv:readonly string[])=>({argv:['fixture-sandbox',...argv],enforcement:'full' as const})},probeCwd:root,resolveObjectDir:()=>object,subprocess:{resolveExecutable:async()=>`${which}.exe`,spawn}}
  return {spawn,options,adapter:which==='claude'?new ClaudeCodeAdapter(options):new CodexCliAdapter(options)}
}
describe('bounded runtime adapters',()=>{
  it.each(['claude','codex'] as const)('normalizes %s JSONL and uses an object cwd and piped task',async which=>{
    const {adapter,spawn}=fixture(which),events=vi.fn()
    expect(await adapter.probe()).toMatchObject({available:true,degraded:false})
    await expect(adapter.run({task:'-not-an-option',objectId:id},events)).resolves.toEqual({summary:'均值 6',tokensIn:12,tokensOut:3})
    const spec=spawn.mock.calls.at(-1)![0];expect(spec.cwd).toEqual(object);expect(spec.stdio.stdin).toEqual({data:'-not-an-option'});expect(spec.argv).not.toContain('-not-an-option');expect(events).toHaveBeenCalled()
    expect(spec.argv).toEqual(expect.arrayContaining(which==='claude'?['--restricted','--tools','','dontAsk','none','--safe-mode']:['never','--ignore-user-config','--disable','hooks']))
  })
  it('fails closed for missing executables, unsupported versions, and invalid scope',async()=>{
    const {options,spawn}=fixture('claude')
    const missing=new ClaudeCodeAdapter({...options,subprocess:undefined});expect(await missing.probe()).toMatchObject({available:false,degraded:true})
    expect(await new CodexCliAdapter(options).probe()).toMatchObject({available:false,degraded:true})
    spawn.mockClear();await expect(new ClaudeCodeAdapter(options).run({task:'review',objectId:'../x'},vi.fn())).rejects.toHaveProperty('code','INVALID_OBJECT_ID');expect(spawn).not.toHaveBeenCalled()
    await expect(new ClaudeCodeAdapter({...options,resolveObjectDir:()=>root}).run({task:'review',objectId:id},vi.fn())).rejects.toHaveProperty('code','OBJECT_SCOPE')
  })
  it('rejects missing or partial host confinement before spawning any CLI',async()=>{
    const {options,spawn}=fixture('claude')
    for(const sandbox of [undefined,{confine:async()=>({argv:['wrapper'],enforcement:'partial' as const})}]) {
      const adapter=new ClaudeCodeAdapter({...options,...(sandbox?{sandbox}:{sandbox:undefined})})
      expect(await adapter.probe()).toMatchObject({degraded:true,available:false})
      await expect(adapter.run({objectId:id,task:'review'},vi.fn())).rejects.toHaveProperty('code','RUNTIME_SANDBOX')
    }
    expect(spawn).not.toHaveBeenCalled()
  })
  it.each(['claude','codex'] as const)('retains version and refuses work on %s auth/sandbox failure',async which=>{
    const {adapter,spawn}=fixture(which), normal=spawn.getMockImplementation()!
    spawn.mockImplementation(spec=>{
      if(!spec.argv.includes(which==='claude'?'status':'sandbox'))return normal(spec)
      const proc=normal(spec);proc.stdout=Readable.from([which==='claude'?'{"loggedIn":false}':'']);return proc
    })
    expect(await adapter.probe()).toMatchObject({available:false,degraded:true,version:expect.any(String),reason:expect.stringMatching(which==='claude'?/登录/:/沙箱/)})
    await expect(adapter.run({task:'review',objectId:id},vi.fn())).rejects.toHaveProperty('code',which==='claude'?'RUNTIME_AUTH':'RUNTIME_SANDBOX')
    expect(spawn.mock.calls.some(([spec])=>spec.stdio.stdin!=='ignore')).toBe(false)
  })
  it('does not treat partial text or a failed terminal event as a result',()=>{
    const proto=new RunProtocol('codex');proto.accept(JSON.stringify(codexSuccess[0]));expect(()=>proto.completed()).toThrow();proto.accept(JSON.stringify({type:'turn.failed'}));proto.accept(JSON.stringify(codexSuccess[1]));expect(()=>proto.completed()).toThrow()
    const c=new RunProtocol('claude-code');c.accept(JSON.stringify({...claudeSuccess,is_error:true}));expect(()=>c.completed()).toThrow();expect(()=>c.accept('broken')).toThrow()
  })
  it('propagates cancellation and waits for process teardown',async()=>{
    const ticket=new AbortController(),ready=Promise.withResolvers<void>(),waitForExit=vi.fn(async()=>true),terminate=vi.fn()
    const {adapter}=fixture('claude',s=>{const stdout=new PassThrough();const done=new Promise<{exitCode:null;signal:null}>(r=>s.signal.addEventListener('abort',()=>{stdout.end();r({exitCode:null,signal:null})},{once:true}));ready.resolve();return {stdout,stderr:Readable.from([]),done,waitForExit,terminate}})
    const work=adapter.run({task:'review',objectId:id,signal:ticket.signal},vi.fn());await ready.promise;ticket.abort();await expect(work).rejects.toBe(ticket.signal.reason);expect(terminate).toHaveBeenCalled();expect(waitForExit).toHaveBeenCalled()
  })
  it('preserves native supervisor/child authorization and admission semantics',()=>{
    const engine={dispatch:vi.fn(),stopSession:vi.fn()};const adapter=new DshNativeAdapter(engine);const request={presetId:'werden-literature',task:'review'};adapter.dispatch('parent',request);adapter.cancel('parent','active');expect(engine.dispatch).toHaveBeenCalledWith('parent',request,undefined);expect(engine.stopSession).toHaveBeenCalledWith('parent','active')
  })
})
