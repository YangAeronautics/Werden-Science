import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { SessionBinding } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { expect, it, vi } from 'vitest'
import { continuityContributor } from '../src/continuity.ts'
import { decorate, isReadOnlyTool } from '../src/decorate.ts'
import type { Orchestrator } from '../src/orchestrator.ts'

function fixture() {
  const binding: SessionBinding = {sessionId:'s', topicId:'t', presetId:'werden-supervisor', title:'test', state:'active'}
  const getBinding = vi.fn((_id:string):SessionBinding|undefined => binding)
  const topic = vi.fn(() => ({title:'泛化', phase:'ideating', summary:'小样本\n效应' + '文'.repeat(9000)}))
  const source = {seq:1, refs:[{kind:'question',version:1,questionId:'q'}]}
  const sources = vi.fn(() => [source])
  const recent = vi.fn(() => [
    {topicId:'t', title:'再试一次', status:'pending_confirmation', next:'不可执行', expiresAt:Date.now()+60000},
    {topicId:'t', title:'旧证据', status:'confirmed', needsReview:true, next:'旧路线'},
    {topicId:'t', title:'改道', status:'confirmed', after:'分组评估', next:'准备测试集'},
    {topicId:'other', title:'秘密', status:'confirmed'},
  ])
  const propose = vi.fn(() => ({confirmationId:'id', revision:1, status:'pending_confirmation'}))
  const read = vi.fn(() => ({topicId:'t', brief:{topicId:'t',asOfSeq:10, blockers:[{kind:'session',summary:'私密运行细节'}],nextActions:[]}}))
  const clue = { topicId:'t', sessionId:'previous', sourceSeq:4, hostSeq:23, clueId:'clue', revision:1, summary:'检查另一种解释', createdAt:1 }
  const continuityCapture = {
    read:vi.fn(() => ({background:{topicId:'t',summary:'',fingerprint:'fp',updatedAt:2,provisional:false},clues:[clue],degraded:false})),
    dismiss:vi.fn(),
  }
  const ws = {getBinding, latestEventSeq:()=>11, continuity:{read},continuityReview:{topic, sources, recent, propose},continuityCapture}
  const contributor = continuityContributor(ws as unknown as WerdenWorkspaceService)
  const tools = contributor.tools(binding)
  const controller = new AbortController()
  const exec = {agent:{id:'s'},signal:controller.signal} as ToolRunContext
  const call = (verb:string,args:Record<string,unknown>={},ctx=exec) => tools.find(t=>t.name===`werden_continuity_${verb}`)!.execute(args,ctx)
  return {binding, contributor, tools, controller, call, exec, ws, source}
}

it('separates facts, stale evidence, suggestions and pending changes within a bounded brief', async () => {
  const {binding, contributor, call, ws, source} = fixture()
  const value = contributor.render(binding)
  expect(value.length).toBeLessThanOrEqual(1200)
  for (const line of ['背景：小样本 效应','阶段：ideating','待复核：旧证据','已确认：改道','待确认：再试一次','阻塞：session','下一步建议：准备测试集','STALE_BRIEF']) expect(value).toContain(line)
  expect(value).not.toMatch(/秘密|私密运行细节|旧路线|不可执行/)
  expect(ws.continuityReview.sources).not.toHaveBeenCalled()
  const details = await call('read')
  expect(details).toMatchObject({degraded:true,reason:'STALE_BRIEF',sources:[source]})
  expect(JSON.stringify(details)).not.toMatch(/秘密|私密运行细节/)
})

it('binds proposal identity to the current root supervisor and offers no approval tool', async () => {
  const {tools, call, ws, source} = fixture()
  expect(tools.map(t=>t.name)).toEqual(['werden_continuity_read','werden_continuity_dismiss','werden_continuity_propose'])
  expect(tools.map(t=>isReadOnlyTool(t.name))).toEqual([true,false,false])
  const input = {kind:'decision',opId:'op',title:'转向',before:'A',after:'B',rationale:'比较结果',next:'复核',sourceSeqs:[1],refs:source.refs}
  await expect(call('propose', {...input,sourceSessionId:'fake',topicId:'other',status:'confirmed'})).resolves.toMatchObject({confirmationId:'id',status:'pending_confirmation'})
  expect(ws.continuityReview.propose).toHaveBeenCalledWith({...input,sourceSessionId:'s',topicId:'t'})
})

it('rejects stale, archived, pending, foreign and delegated scopes and obeys cancellation', async () => {
  const {contributor, binding, call, ws, exec, controller} = fixture()
  const denied = {code:'CONTINUITY_SCOPE_DENIED'}
  await expect(call('read',{}, {...exec,agent:{id:'other'}} as ToolRunContext)).rejects.toMatchObject(denied)
  for (const row of [undefined,{...binding,state:'archived' as const},{...binding,state:'pending' as const},
    {...binding,topicId:'other'}, {...binding,presetId:'werden-ideation'}]) {
    ws.getBinding.mockReturnValue(row)
    expect(contributor.render(binding)).toBe('')
    await expect(call('read')).rejects.toMatchObject(denied)
  }
  const child = {...binding,parentSessionId:'parent'}
  ws.getBinding.mockReturnValue(child)
  expect(contributor.render(child)).toBe('课题阶段：ideating')
  expect(contributor.tools(child)).toEqual([])
  await expect(call('propose',{kind:'milestone',opId:'o',title:'M1',before:'A',after:'B',rationale:'R',next:'N',sourceSeqs:[1],refs:[{kind:'question',questionId:'q',version:1}]})).rejects.toMatchObject(denied)
  await expect(call('dismiss',{clueId:'clue',expectedRevision:1})).rejects.toMatchObject(denied)
  expect(ws.continuityCapture.read).not.toHaveBeenCalled()
  expect(ws.continuityCapture.dismiss).not.toHaveBeenCalled()
  expect(ws.continuity.read).not.toHaveBeenCalled()
  expect(ws.continuityReview.propose).not.toHaveBeenCalled()
  controller.abort()
  await expect(call('read')).rejects.toMatchObject({name:'AbortError'})
})

it('uses cached background, preserves clue provenance and keeps dismiss independent of formal proposals', async () => {
  const {call, ws, source, contributor, binding} = fixture()
  const capture = ws.continuityCapture
  const saved = capture.read()
  saved.background.summary = '研究目标：提高泛化能力'
  capture.read.mockReturnValue(saved)
  const brief = contributor.render(binding)
  expect(brief).toContain('背景：研究目标：提高泛化能力')
  expect(brief).toContain('待核实线索：检查另一种解释')
  expect(brief).not.toContain('已确认：检查另一种解释')
  expect(capture.read).toHaveBeenCalledWith('t',2)
  const detail = await call('read')
  expect(detail).toMatchObject({background:saved.background.summary, clues:[{clueId:'clue',revision:1,sessionId:'previous',sourceSeq:4,hostSeq:23}]})
  saved.background.provisional = true
  expect(contributor.render(binding)).toContain('背景：（口述待核实）研究目标')
  await expect(call('read')).resolves.toMatchObject({provisional:true})
  const input = {clueId:'clue',kind:'decision',opId:'op',title:'转向',before:'A',after:'B',rationale:'R',next:'N'}
  await expect(call('propose',input)).rejects.toMatchObject({code:'INVALID_ARGS'})
  expect(ws.continuityReview.propose).not.toHaveBeenCalled()
  const proposal = {...input,refs:source.refs,sourceSeqs:[source.seq]}
  await call('propose',proposal)
  expect(ws.continuityReview.propose).toHaveBeenCalledWith({...proposal,topicId:'t',sourceSessionId:'s'})
  expect(capture.dismiss).not.toHaveBeenCalled()
  await expect(call('dismiss',{clueId:'second',expectedRevision:3})).resolves.toMatchObject({status:'dismissed'})
  expect(capture.dismiss).toHaveBeenCalledWith({clueId:'second',expectedRevision:3,topicId:'t',sourceSessionId:'s'})
})

it('refuses foreign capture data and falls back visibly when capture storage fails',async()=>{
  const {call,ws,binding,contributor} = fixture()
  const saved = ws.continuityCapture.read()
  saved.clues[0]!.topicId='other'
  ws.continuityCapture.read.mockReturnValue(saved)
  expect(contributor.render(binding)).not.toContain('检查另一种解释')
  await expect(call('read')).rejects.toMatchObject({code:'CONTINUITY_SCOPE_DENIED'})
  ws.continuityCapture.read.mockImplementation(()=>{throw new Error('PRIVATE')})
  expect(contributor.render(binding)).toContain('CAPTURE_UNAVAILABLE')
  await expect(call('read')).resolves.toMatchObject({degraded:true, captureReason:'CAPTURE_UNAVAILABLE',clues:[]})
})

it('reports unavailable storage without disclosing raw errors', async () => {
  const {ws, contributor, binding, call} = fixture()
  ws.continuity.read.mockImplementation(()=>{throw new Error('PRIVATE')})
  expect(contributor.render(binding)).toContain('未写入长期课题连续性记忆')
  expect(contributor.render(binding)).not.toContain('PRIVATE')
  await expect(call('read')).resolves.toMatchObject({degraded:true,reason:'SOURCE_UNAVAILABLE'})
})

it('decorates only managed agents and unregisters context and tools on fiber disposal', async () => {
  const {ws,binding,contributor} = fixture()
  const root = new Context()
  const registered = new Set<string>()
  const attach = (row:{name:string}) => { registered.add(row.name); return () => registered.delete(row.name) }
  const noop = () => () => {}
  const ctx = {on:noop, get:()=>undefined, tools:{register:attach,guard:noop,get:()=>undefined},systemPrompt:{section:attach,context:attach}}
  const ordinary = vi.fn(attach)
  root.provide('agents',{list:()=>[{id:'s',ctx},{id:'plain',ctx:{...ctx,systemPrompt:{section:ordinary,context:ordinary}}}]} as never)
  ws.getBinding.mockImplementation(id=>id==='s'?binding:undefined)
  const service = {
    ws: {...ws, appendEvent: (event:string,data:unknown)=>{ throw new Error(JSON.stringify({event,data})) }}, pinned:()=>({id:binding.presetId,runtime:'dsh-native',systemPrompt:'控制',skills:[]}),
    domainFor:()=>({tools:[],promptSection:''}), listContextContributors:()=>[contributor], onDomainsChanged:noop,
  } as unknown as Orchestrator
  const fiber = root.plugin((ctx:Context)=>decorate(ctx,service))
  try {
    await fiber.await()
    expect(ordinary).not.toHaveBeenCalled()
    expect(registered.has('werden:contrib:continuity')).toBe(true)
    expect(registered.has('werden_continuity_propose')).toBe(true)
  } finally { await fiber.dispose(); await root.fiber.dispose() }
  expect(registered.size).toBe(0)
})

it('includes a read-only cross-topic memory summary for the singleton supervisor when other active topics exist', () => {
  const { binding, ws } = fixture()
  const wsWithSnap = {
    ...ws,
    snapshot: () => ({
      topics: [
        { id: 't', title: '泛化', phase: 'ideating', updatedAt: 10 },
        { id: 't2', title: '稀疏注意力压缩', phase: 'experimenting', updatedAt: 20 },
        { id: 't3', title: '已归档旧题', phase: 'archived', archived: true, updatedAt: 30 },
      ],
      nodes: [
        { id: 'n1', topicId: 't2', archived: false },
        { id: 'n2', topicId: 't2', archived: false },
      ],
      edges: [],
    }),
  }
  const contributor = continuityContributor(wsWithSnap as unknown as WerdenWorkspaceService)
  const text = contributor.render(binding)
  expect(text).toContain('跨课题记忆（只读概览）：共 1 个其他活跃课题 — 稀疏注意力压缩（experimenting，2 项产物）')
  expect(text).not.toContain('已归档旧题')
})
