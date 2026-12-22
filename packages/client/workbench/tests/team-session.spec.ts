import {afterEach,expect,it,vi} from 'vitest'
import { SessionClient, threadFor } from '../../ui-kit/src/client/session-client.ts'
import { applyDraft, projectMember, type Member, type Run } from '../../ui-kit/src/client/team-model.ts'
import { request } from '../../ui-kit/src/client/hub-http.ts'

const row:Member = {id:'a',name:'测试成员',role:'文献',kind:'custom',runtime:'dsh-native',revision:2,mode:'all',model:'auto',systemPrompt:'证据',tone:1,isModified:true,skills:[],plugins:['papers'],mcpServers:['cite'],permissions:{default:'ask',mcp:'restrict',overrides:{papers:'deny'},write_werden_dir:'deny'}}
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers()})
it('preserves the stored deny policy and MCP classification across editor drafts',()=>{
  const a=projectMember(row,[])
  expect(a.permissions).toEqual({papers:'restrict',cite:'restrict'})
  const spec=applyDraft(row,{prompt:'查证',plugins:['papers','cite'],permissions:{papers:'allow',cite:'ask'}},[])
  expect(spec.permissions).toMatchObject({write_werden_dir:'deny',overrides:{papers:'deny',cite:'ask'}})
  expect(spec.mcpServers).toEqual(['cite']);expect(spec.systemPrompt).toBe('查证')
})
it('shows only measured tokens, and pending approvals take precedence',()=>{
  const run:Run={runId:'1',agentId:'a',sessionId:null,startedAt:'today',summary:'校对',status:'waiting_approval',tokensIn:null,tokensOut:null}
  expect(projectMember(row,[run]).stats).toBeUndefined()
  expect(projectMember(row,[{...run,tokensIn:2,tokensOut:8}])).toMatchObject({status:'waiting_approval',stats:{tokens:10,tasks:1}})
})
it('switches, reads, sends and disposes the actual selected binding',async()=>{
  vi.useFakeTimers(); const binding={sessionId:'real-uuid',topicId:'t',presetId:'a',title:'旧修订名称',agentRevision:2}; const detail={binding,running:false,messages:[{id:'seq',role:'assistant' as const,parts:[{type:'text',text:'真实回复'}]}]}
  const fetcher=vi.fn(async(url:string,init:RequestInit)=>new Response(JSON.stringify(url.endsWith('/sessions')?binding:init.method==='GET'?detail:{})));vi.stubGlobal('fetch',fetcher)
  const changed=vi.fn(); const s=new SessionClient(changed,vi.fn());await s.open('a','t');await s.send('你好')
  expect(fetcher.mock.calls.map(c=>c[0])).toEqual(['/werden/api/sessions','/werden/api/sessions/real-uuid','/werden/api/sessions/real-uuid/prompt']);expect(changed).toHaveBeenLastCalledWith(detail)
  expect(JSON.parse(String(fetcher.mock.calls[0]![1].body))).toEqual({presetId:'a',topicId:'t'})
  expect(threadFor(detail)[0]).toMatchObject({authorLabel:'旧修订名称',parts:[{type:'text',text:'真实回复'}]})
  s.dispose();await vi.advanceTimersByTimeAsync(5000);expect(fetcher).toHaveBeenCalledTimes(3);await expect(s.send('旧消息')).rejects.toThrow('打开')
})
it('blocks sends to a stale binding during a switch, and displays owner rejection',async()=>{
  const fetcher=vi.fn(async()=>new Response(JSON.stringify({message:'所有者权限不足',code:'FORBIDDEN'}),{status:403}));vi.stubGlobal('fetch',fetcher)
  const s=new SessionClient(vi.fn(),vi.fn());const next=s.open('other');await expect(s.send('不可误发')).rejects.toThrow('打开');await expect(next).rejects.toThrow('FORBIDDEN');s.dispose()
  await expect(request('agents/list',{})).rejects.toThrow('所有者权限不足');expect(fetcher).toHaveBeenCalledWith('/werden/api/agents/list',expect.objectContaining({method:'POST',credentials:'same-origin',body:'{}'}))
})
