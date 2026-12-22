import { mkdtempSync,rmSync } from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Context} from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import {expect,it,vi} from 'vitest'
import {observeIdle} from '../src/idle-observer.ts'
import {Orchestrator} from '../src/orchestrator.ts'
import {sessionTools} from '../src/tools.ts'

it('commits a dispatch before delivery, then relays a report into the original supervisor',async()=>{
  const ctx=new Context(),dataRoot=mkdtempSync(join(tmpdir(),'werden-dispatch-'))
  const fiber=ctx.plugin(workspace,{dataRoot});await fiber.await()
  const sessions:string[]=[],messages:string[]=[]
  const engine=new Orchestrator(ctx.werdenWorkspace,{async create(req){sessions.push(req.agentPreset);expect(req.cwd).toBe(dataRoot);return req},async admit(_id,key){return key==='confirmed'||key==='held-launch'?'present':key==='unreadable'?'unreadable':'absent'},async prompt(req){messages.push(`${req.sessionId}:${req.mode}:${req.form}:${req.content[0]?.text ?? ''}`)},cancel(){}})
  try{
    ctx.werdenWorkspace.upsertTopic({id:'t',title:'Topic',slug:'topic',phase:'surveying',updatedAt:1})
    const sup=await engine.ensureSession({presetId:'werden-supervisor',topicId:'t'})
    const unregister=engine.registerSpecialistDomain({presetId:'werden-literature',nodeKind:'survey',tools:[],skills:[],promptSection:'literature'})
    ctx.werdenWorkspace.upsertTopic({id:'origin',title:'Origin',slug:'origin',phase:'surveying',updatedAt:1})
    const objectId=(await ctx.werdenObjects.create('survey','origin')).id
    const request={topicId:'t',presetId:'werden-literature',task:'比较测量方法',objectId}
    const dispatch=sessionTools(engine,sup).find(tool=>tool.name==='werden_dispatch_session')!
    expect(()=>engine.dispatch(sup.sessionId,request)).toThrow('科研对象须挂载在当前课题')
    ctx.werdenWorkspace.shareObject('t',objectId)
    const ticket=engine.dispatch(sup.sessionId,request)
    expect(dispatch.output.presentationMeta!(request,ticket)).toEqual({status:'dispatched',sessionId:ticket.sessionId,objectId:ticket.objectId,opId:ticket.opId,presetId:'werden-literature',title:'派发任务',summary:'比较测量方法',deliverable:false})
    const delegate=sessionTools(engine,sup).find(tool=>tool.name==='delegate_agent')!
    expect(delegate.output.presentationMeta!({}, {runId:'r',status:'waiting_approval',summary:'待\n审批',sessionId:sup.sessionId})).toEqual({runId:'r',status:'waiting_approval',title:'委派成员',summary:'待 审批',deliverable:false})
    expect(delegate.output.presentationMeta!({}, {runtime:'dsh-native',objectId,sessionId:ticket.sessionId})).toMatchObject({objectId,sessionId:ticket.sessionId})
    expect(messages).toEqual([]);expect(ticket.status).toBe('dispatched')
    expect(ctx.werdenWorkspace.getBinding(ticket.sessionId)?.state).toBe('pending');await engine.drain();expect(ctx.werdenWorkspace.getBinding(ticket.sessionId)?.state).toBe('active');expect(sessions).toEqual(['werden-supervisor','werden-literature'])
    expect(ticket.objectId).toBe(objectId)
    expect(ctx.werdenWorkspace.getBinding(ticket.sessionId)).not.toHaveProperty('nodeId')
    await ctx.werdenObjects.writeDraft(objectId,'report.md','sample',0)
    expect(await ctx.werdenObjects.read(objectId,'report.md')).toBe('sample')
    await engine.ensureSession({sessionId:ticket.sessionId});expect(sessions).toEqual(['werden-supervisor','werden-literature'])
    const queued=messages.find(line=>line.startsWith(`${ticket.sessionId}:queue:task:`))
    expect(JSON.parse(queued?.slice(queued.indexOf('{'))??'{}')).toMatchObject({kind:'task',objectId,sessionId:ticket.sessionId,task:'比较测量方法',objectAddress:`werden:survey/${objectId}`})
    expect(messages.some(line=>line.startsWith(`${sup.sessionId}:inject:notice:`))).toBe(true)
    engine.dispatch(sup.sessionId,{...request,sessionId:ticket.sessionId,task:'补核'})
    await engine.drain()
    expect(messages.some(line=>line.includes(`补核\n\n@Object werden:survey/${objectId}\nobjectId: ${objectId}`))).toBe(true)
    expect(engine.readAssignment(ticket.sessionId).text).toBe('比较测量方法')
    const report=sessionTools(engine,ctx.werdenWorkspace.getBinding(ticket.sessionId)!).find(tool=>tool.name==='werden_report_to_supervisor')!
    const progress={status:'progress' as const,summary:'还在读',artifacts:['werden:paper/unverified']}
    const receipt=engine.report(ticket.sessionId,progress)
    expect(report.output.presentationMeta!(progress,receipt)).toEqual({reportStatus:'progress',relayed:false,title:'分身回报',summary:'还在读',deliverable:false})
    expect(ctx.werdenWorkspace.listOperations().filter(op=>op.kind==='relay')).toHaveLength(0)
    const question=engine.report(ticket.sessionId,{status:'progress',summary:'需要口径',artifacts:[],question:'用哪一年的数据？'})
    const again=engine.report(ticket.sessionId,{status:'progress',summary:'需要口径',artifacts:[],question:'用哪一年的数据？'})
    expect(again).toEqual(question)
    expect(ctx.werdenWorkspace.listOperations().filter(op=>op.kind==='relay')).toHaveLength(1)
    engine.report(ticket.sessionId,{status:'completed',summary:'完成比较',artifacts:[]});await engine.drain()
    expect(messages.filter(line=>line.includes(':steer:relay:'))).toHaveLength(2)
    const follow=engine.sendToSession(sup.sessionId,ticket.sessionId,'请复核');await engine.drain()
    const rows=[{type:'turn/start',seq:9,data:{turn:2}},{type:'user/message',seq:10,data:{source:{rpcId:follow.opId}}},{type:'assistant/message',seq:11,data:{message:{content:[{type:'text',text:'缺少原文'}]}}},{type:'turn/end',seq:12,data:{turn:2}}];const session={id:ticket.sessionId,snapshotEvents:()=>rows};observeIdle(engine,session);observeIdle(engine,session);await engine.drain();expect(ctx.werdenWorkspace.listOperations().filter(op=>op.opId.startsWith('idle-report:'))).toHaveLength(1)
    const interrupted = { id: ticket.sessionId, snapshotEvents: () => [
      ...rows.slice(0, 2),
      { type: 'tool/call', seq: 13, data: { name: 'werden_paper_detail' } },
      { type: 'tool/result', seq: 14, data: { message: { isError: false } } },
      { type: 'turn/end', seq: 15, data: { turn: 2, reason: { kind: 'aborted' } } },
    ] }
    observeIdle(engine, interrupted)
    await engine.drain()
    expect(messages.some(line => line.includes('已中止') && line.includes('调用工具 1 次'))).toBe(true)
    for(const key of ['confirmed','unknown','unreadable']){ctx.werdenWorkspace.enqueue({opId:key,kind:'relay',payload:{sessionId:sup.sessionId,text:'recover'}});ctx.werdenWorkspace.transition(key,'pending','dispatching');ctx.werdenWorkspace.transition(key,'dispatching','needs-confirmation')}
    ctx.werdenWorkspace.enqueue({opId:'held-launch',kind:'launch',payload:{sessionId:ticket.sessionId,text:'已投',parent:sup.sessionId}});ctx.werdenWorkspace.transition('held-launch','pending','dispatching');ctx.werdenWorkspace.transition('held-launch','dispatching','needs-confirmation')
    const before=messages.length;await engine.reconcile();await engine.drain();expect(ctx.werdenWorkspace.getOperation('confirmed')?.status).toBe('completed');expect(ctx.werdenWorkspace.getOperation('unknown')?.status).toBe('failed');expect(ctx.werdenWorkspace.getOperation('unreadable')?.status).toBe('needs-confirmation');expect(ctx.werdenWorkspace.getOperation('held-launch')?.status).toBe('completed');expect(ctx.werdenWorkspace.getOperation(`accepted:${ticket.sessionId}`)?.kind).toBe('notice');expect(messages.length).toBe(before)
    unregister();expect(()=>engine.dispatch(sup.sessionId,request)).toThrow('板块未启用')
  }finally{await engine.dispose();await fiber.dispose();await ctx.fiber.dispose();rmSync(dataRoot,{recursive:true,force:true})}
})

it('skips a launch the host already holds and truncates the next task card', async () => {
  const ctx = new Context(), dataRoot = mkdtempSync(join(tmpdir(), 'werden-held-'))
  const fiber = ctx.plugin(workspace, { dataRoot }); await fiber.await()
  const held = new Set<string>(), prompts: { mode: string; form: string; text: string }[] = []
  const engine = new Orchestrator(ctx.werdenWorkspace, {
    async create(req) { return req },
    async admit(_id, requestId) { return held.has(requestId) ? 'present' : 'absent' },
    async prompt(req) { prompts.push({ mode: req.mode, form: req.form, text: req.content[0]?.text ?? '' }) },
    cancel() {},
  })
  try {
    ctx.werdenWorkspace.upsertTopic({ id: 't', title: 'Topic', slug: 'topic', phase: 'surveying', updatedAt: 1 })
    const sup = await engine.ensureSession({ presetId: 'werden-supervisor', topicId: 't' })
    engine.registerSpecialistDomain({ presetId: 'werden-literature', nodeKind: 'survey', tools: [], skills: [], promptSection: 'literature' })
    const first = engine.dispatch(sup.sessionId, { topicId: 't', presetId: 'werden-literature', task: '短任务' })
    held.add(first.opId)
    await engine.drain()
    expect(prompts.map(item => item.mode)).toEqual(['inject'])
    expect(ctx.werdenWorkspace.getOperation(first.opId)?.status).toBe('completed')
    prompts.length = 0
    const task = '长'.repeat(1501)
    const second = engine.dispatch(sup.sessionId, { topicId: 't', presetId: 'werden-literature', task })
    await engine.drain()
    const queued = prompts.find(item => item.mode === 'queue')
    expect(JSON.parse(queued?.text ?? '{}')).toMatchObject({ kind: 'task', task: '长'.repeat(1500), taskChars: 1501, taskRead: second.opId })
    expect(engine.readAssignment(second.sessionId, second.opId).text).toBe(task)
  } finally { await engine.dispose(); await fiber.dispose(); await ctx.fiber.dispose(); rmSync(dataRoot, { recursive: true, force: true }) }
})

it('retries a delivery that never reached the inbox and fails one whose write cannot be found', async () => {
  const ctx = new Context(), dataRoot = mkdtempSync(join(tmpdir(), 'werden-unread-'))
  const fiber = ctx.plugin(workspace, { dataRoot }); await fiber.await()
  let mode: 'absent' | 'throw' | 'unreadable' = 'absent'
  let promptCode = 'SESSION_NOT_LOADED'
  let written = false
  let prompts = 0
  const engine = new Orchestrator(ctx.werdenWorkspace, {
    async create(req) { return req },
    async admit() {
      if (written && mode === 'throw') throw new Error('history offline')
      if (mode === 'throw') return 'absent'
      return mode
    },
    async prompt() { prompts += 1; written = true; throw Object.assign(new Error('transport'), { code: promptCode }) },
    cancel() {},
  })
  try {
    ctx.werdenWorkspace.upsertTopic({ id: 't', title: 'Topic', slug: 'topic', phase: 'surveying', updatedAt: 1 })
    const sup = await engine.ensureSession({ presetId: 'werden-supervisor', topicId: 't' })
    engine.registerSpecialistDomain({ presetId: 'werden-literature', nodeKind: 'survey', tools: [], skills: [], promptSection: 'literature' })
    const missing = engine.dispatch(sup.sessionId, { topicId: 't', presetId: 'werden-literature', task: '找不到' })
    await engine.drain()
    expect(ctx.werdenWorkspace.getOperation(missing.opId)).toMatchObject({ status: 'pending', result: { reason: 'not-sent' } })
    mode = 'unreadable'
    written = false
    const early = engine.dispatch(sup.sessionId, { topicId: 't', presetId: 'werden-literature', task: '先读失败' })
    await engine.drain()
    expect(prompts).toBe(1)
    expect(ctx.werdenWorkspace.getOperation(early.opId)).toMatchObject({ status: 'pending', result: { reason: 'not-sent' } })
    mode = 'absent'
    promptCode = 'DELIVERY_UNCERTAIN'
    written = false
    const lost = engine.dispatch(sup.sessionId, { topicId: 't', presetId: 'werden-literature', task: '写过但找不到' })
    await engine.drain()
    expect(ctx.werdenWorkspace.getOperation(lost.opId)?.status).toBe('failed')
    mode = 'throw'
    promptCode = 'DELIVERY_UNCERTAIN'
    written = false
    const uncertain = engine.dispatch(sup.sessionId, { topicId: 't', presetId: 'werden-literature', task: '写过但读不到' })
    await engine.drain()
    expect(ctx.werdenWorkspace.getOperation(uncertain.opId)?.status).toBe('needs-confirmation')
    ctx.werdenWorkspace.enqueue({ opId: 'parked', kind: 'launch', payload: { sessionId: early.sessionId, text: '未发送' } })
    ctx.werdenWorkspace.transition('parked', 'pending', 'dispatching')
    ctx.werdenWorkspace.transition('parked', 'dispatching', 'needs-confirmation', { reason: 'not-sent' })
    mode = 'absent'
    await engine.reconcile()
    expect(ctx.werdenWorkspace.getOperation('parked')).toMatchObject({ status: 'pending', result: { reason: 'not-sent' } })
  } finally { await engine.dispose(); await fiber.dispose(); await ctx.fiber.dispose(); rmSync(dataRoot, { recursive: true, force: true }) }
})

it('does not treat an unflushed inbox message as delivered', async () => {
  const ctx = new Context(), dataRoot = mkdtempSync(join(tmpdir(), 'werden-unflushed-'))
  const fiber = ctx.plugin(workspace, { dataRoot }); await fiber.await()
  const seen = new Set<string>()
  let prompts = 0
  const engine = new Orchestrator(ctx.werdenWorkspace, {
    async create(req) { return req },
    async admit(_id, requestId) { return seen.has(requestId) ? 'present' : 'absent' },
    async prompt(request) { prompts += 1; seen.add(request.requestId); throw Object.assign(new Error('disk'), { code: 'DELIVERY_UNCERTAIN' }) },
    cancel() {},
  })
  try {
    ctx.werdenWorkspace.upsertTopic({ id: 't', title: 'Topic', slug: 'topic', phase: 'surveying', updatedAt: 1 })
    const sup = await engine.ensureSession({ presetId: 'werden-supervisor', topicId: 't' })
    engine.registerSpecialistDomain({ presetId: 'werden-literature', nodeKind: 'survey', tools: [], skills: [], promptSection: 'literature' })
    const held = engine.dispatch(sup.sessionId, { topicId: 't', presetId: 'werden-literature', task: '落盘失败' })
    await engine.drain()
    expect(ctx.werdenWorkspace.getOperation(held.opId)).toMatchObject({ status: 'needs-confirmation', result: { code: 'DELIVERY_UNCERTAIN' } })
    expect(ctx.werdenWorkspace.getOperation(`accepted:${held.sessionId}`)).toBeUndefined()
    engine.sendToSession(sup.sessionId, held.sessionId, '再补一句')
    await engine.drain()
    expect(prompts).toBe(1)
  } finally { await engine.dispose(); await fiber.dispose(); await ctx.fiber.dispose(); rmSync(dataRoot, { recursive: true, force: true }) }
})

it('stops retrying a busy session after five attempts', async () => {
  const ctx = new Context(), dataRoot = mkdtempSync(join(tmpdir(), 'werden-busy-'))
  const fiber = ctx.plugin(workspace, { dataRoot }); await fiber.await()
  let now = 1_700_000_000_000
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
  const engine = new Orchestrator(ctx.werdenWorkspace, {
    async create(req) { return req },
    async admit() { return 'absent' },
    async prompt() { throw Object.assign(new Error('busy'), { code: 'session/agent-busy' }) },
    cancel() {},
  })
  try {
    ctx.werdenWorkspace.upsertTopic({ id: 't', title: 'Topic', slug: 'topic', phase: 'surveying', updatedAt: 1 })
    const sup = await engine.ensureSession({ presetId: 'werden-supervisor', topicId: 't' })
    engine.registerSpecialistDomain({ presetId: 'werden-literature', nodeKind: 'survey', tools: [], skills: [], promptSection: 'literature' })
    const busy = engine.dispatch(sup.sessionId, { topicId: 't', presetId: 'werden-literature', task: '会话正忙' })
    const retried: string[] = []
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await engine.drain()
      retried.push(ctx.werdenWorkspace.getOperation(busy.opId)?.status ?? '')
      now += 400_000
    }
    expect(retried).toEqual(['pending', 'pending', 'pending', 'pending', 'pending'])
    await engine.drain()
    expect(ctx.werdenWorkspace.getOperation(busy.opId)?.status).toBe('failed')
  } finally { clock.mockRestore(); await engine.dispose(); await fiber.dispose(); await ctx.fiber.dispose(); rmSync(dataRoot, { recursive: true, force: true }) }
})

it('proposes all nine Object kinds without writing, then dispatches around a confirmed figure',async()=>{
  const ctx=new Context(),dataRoot=mkdtempSync(join(tmpdir(),'werden-node-tool-'))
  const fiber=ctx.plugin(workspace,{dataRoot});await fiber.await()
  const ws=ctx.werdenWorkspace, engine=new Orchestrator(ws,{async create(req){return req},async admit(){return 'absent'},async prompt(){},cancel(){}})
  try {
    ws.upsertTopic({id:'t',title:'Topic',slug:'topic',phase:'surveying',updatedAt:1})
    const sup=await engine.ensureSession({presetId:'werden-supervisor',topicId:'t'})
    const tool=sessionTools(engine,sup).find(t=>t.name==='werden_propose_object')!
    const exec={signal:new AbortController().signal} as Parameters<typeof tool.execute>[1]
    const before=ws.topicObjectSnapshot('t')
    let staged: {proposalId: string} | undefined
    for (const kind of workspace.WERDEN_OBJECT_KINDS) {
      const proposal = await tool.execute({kind,title:'Proposal'},exec)
      expect(proposal).toEqual({proposalId:expect.any(String),topicId:'t',kind,title:'Proposal',status:'pending'})
      expect(tool.output.presentationMeta!({kind,title:'Proposal'},proposal as never)).toEqual({
        topicId:'t',kind,status:'pending',title:'建议新建科研对象',summary:'Proposal',deliverable:false,
      })
      staged ??= proposal as {proposalId: string}
    }
    await expect(tool.execute({kind:'paper',title:'Asset'},exec)).rejects.toMatchObject({code:'INVALID_ARGS'})
    expect(ws.topicObjectSnapshot('t')).toEqual(before)
    expect(ws.questionCanvas.listPendingProposals('t')).toHaveLength(workspace.WERDEN_OBJECT_KINDS.length)
    // Nothing exists until the researcher confirms one proposal
    const accepted=await ws.acceptCanvasProposal(staged!.proposalId)
    expect(ws.topicObjectSnapshot('t').objects.map(o=>o.objectId)).toEqual([accepted.objectId])
    const figure=await ctx.werdenObjects.create('figure','t')
    const ticket=engine.dispatch(sup.sessionId,{topicId:'t',objectId:figure.id,presetId:'werden-figures',task:'绘图'})
    await engine.drain()
    expect(ws.getBinding(ticket.sessionId)).toMatchObject({presetId:'werden-figures',topicId:'t',state:'active'})
    expect(ticket.objectId).toBe(figure.id)

    // Follow-up delivery preserves objectId (explicit or mentioned), and question_graph renders real questionEdges, objects, and pending-only proposals
    const tools = sessionTools(engine, sup)
    const sendTool = tools.find(t => t.name === 'werden_send_to_session')!
    const sent = await sendTool.execute({ sessionId: ticket.sessionId, text: `续派修改 ${figure.id}` }, exec) as { objectId?: string }
    expect(sent.objectId).toBe(figure.id)
    const graphTool = tools.find(t => t.name === 'werden_question_graph')!
    const p1 = ws.questionCanvas.createProposal({ topicId: 't', level: 'L4', kind: 'create_question', summary: 'Q0', rationale: 'r', payload: { code: 'Q0', title: '总问题', focusTier: 'horizon' } })
    const p2 = ws.questionCanvas.createProposal({ topicId: 't', level: 'L4', kind: 'create_question', summary: 'Q1', rationale: 'r', payload: { code: 'Q1', title: '子问题', focusTier: 'active', fromQuestionId: p1.id, relation: 'decomposes', edgeLabel: '拆解' } })
    await ws.acceptCanvasProposal(p1.id)
    await ws.acceptCanvasProposal(p2.id)
    const snap = await graphTool.execute({ topicId: 't' }, exec)
    const rendered = graphTool.output.render!({ topicId: 't' }, snap as never)[0]!.text
    expect(rendered).toContain('2 问题 | 1 关系边 | 2 对象')
    expect(rendered).toContain('Q0 -[decomposes]-> Q1')
    expect(rendered).toContain(figure.id)
  } finally {await engine.dispose();await fiber.dispose();await ctx.fiber.dispose();rmSync(dataRoot,{recursive:true,force:true})}
})

it('supports scoped domain coordinator sub-delegation, report relay, and sibling halt on winner acceptance', async () => {
  const ctx = new Context(), dataRoot = mkdtempSync(join(tmpdir(), 'werden-domain-sub-'))
  const fiber = ctx.plugin(workspace, { dataRoot }); await fiber.await()
  const ws = ctx.werdenWorkspace
  const cancelled: string[] = [], relayed: Array<{ sessionId: string; mode: string; form: string; text: string }> = []
  const engine = new Orchestrator(ws, {
    async create(req) { return req },
    async admit() { return 'absent' },
    async prompt(req) { relayed.push({ sessionId: req.sessionId, mode: req.mode, form: req.form, text: req.content[0]?.text ?? '' }) },
    cancel({ sessionId }) { cancelled.push(sessionId) },
  })
  engine.prepareCustomPreset = async () => {}
  try {
    ws.upsertTopic({ id: 't', title: 'Math Topic', slug: 'math-topic', phase: 'ideating', updatedAt: 1 })
    const base = ws.agents.get('werden-ideation')!
    ws.agents.save({ ...base, id: 'werden-demo-coord', name: '数学总控', kind: 'custom', mode: 'all', plugins: ['werden-demo-coord'] }, 0)
    ws.agents.save({ ...base, id: 'werden-demo-explorer', name: '证明探索者', kind: 'custom', mode: 'all', plugins: ['werden-demo-explorer'], hierarchy: { parentAgentId: 'werden-demo-coord' } }, 0)
    ws.agents.save({ ...base, id: 'werden-demo-referee', name: '严苛审稿人', kind: 'custom', mode: 'subagent', plugins: ['werden-demo-referee'] }, 0)
    engine.registerSpecialistDomain({
      presetId: 'werden-demo-coord', nodeKind: 'idea', promptSection: 'coord', tools: [], skills: [],
      delegatablePresets: ['werden-demo-referee'],
    })
    engine.registerSpecialistDomain({ presetId: 'werden-demo-explorer', nodeKind: 'idea', promptSection: 'exp', tools: [], skills: [] })
    engine.registerSpecialistDomain({ presetId: 'werden-demo-referee', nodeKind: 'idea', promptSection: 'ref', tools: [], skills: [] })

    const sup = await engine.ensureSession({ presetId: 'werden-supervisor', topicId: 't' })
    const coordTicket = engine.dispatch(sup.sessionId, { topicId: 't', presetId: 'werden-demo-coord', task: '证明主定理' })
    await engine.drain()

    const coordBinding = ws.getBinding(coordTicket.sessionId)!
    expect(engine.domainChildren(coordBinding).map(member => member.id)).toEqual(['werden-demo-explorer', 'werden-demo-referee'])
    const coordTools = sessionTools(engine, coordBinding, engine.canCoordinate(coordBinding))
    const dispatchTool = coordTools.find(t => t.name === 'werden_domain_dispatch')!
    const stopTool = coordTools.find(t => t.name === 'werden_domain_stop')!
    const listTool = coordTools.find(t => t.name === 'werden_domain_list_children')!
    const exec = { signal: new AbortController().signal } as Parameters<typeof dispatchTool.execute>[1]

    // Coordinator spawns two parallel explorer branches and one referee
    const b1 = await dispatchTool.execute({ presetId: 'werden-demo-explorer', task: '路线 A：凸包络' }, exec) as { sessionId: string }
    const b2 = await dispatchTool.execute({ presetId: 'werden-demo-explorer', task: '路线 B：归纳法' }, exec) as { sessionId: string }
    const ref = await dispatchTool.execute({ presetId: 'werden-demo-referee', task: '审稿路线 A' }, exec) as { sessionId: string }
    await engine.drain()

    expect(() => engine.dispatch(sup.sessionId, { presetId: 'werden-demo-explorer', task: '越级派发' }))
      .toThrow(expect.objectContaining({ code: 'DISPATCH_SCOPE' }))
    await expect(engine.ensureSession({ presetId: 'werden-demo-explorer', topicId: 't' }))
      .rejects.toMatchObject({ code: 'DISPATCH_SCOPE' })
    const run = await engine.delegation.start({ agentId: 'werden-demo-explorer', parentSessionId: coordBinding.sessionId, task: '复核原生委派' })
    await engine.drain()
    expect(ws.getBinding(run.sessionId!)?.parentSessionId).toBe(coordBinding.sessionId)
    const owner = ws.agents.get('werden-demo-coord')!
    ws.agents.save({ ...owner, hierarchy: { ...owner.hierarchy, disabledDelegatableAgentIds: ['werden-demo-explorer'] } }, owner.revision)
    expect(engine.domainChildren(coordBinding).map(member => member.id)).toEqual(['werden-demo-referee'])
    expect(() => engine.dispatch(coordBinding.sessionId, { presetId: 'werden-demo-explorer', task: '已撤销授权' }))
      .toThrow(expect.objectContaining({ code: 'DISPATCH_SCOPE' }))

    // Non-whitelisted target is blocked with DISPATCH_SCOPE
    expect(() => engine.dispatch(coordBinding.sessionId, { presetId: 'werden-literature', task: '越界派活' }))
      .toThrow(expect.objectContaining({ code: 'DISPATCH_SCOPE' }))
    // Subagent cannot spawn further children
    expect(() => engine.dispatch(b1.sessionId, { presetId: 'werden-demo-referee', task: '超深派活' }))
      .toThrow(expect.objectContaining({ code: 'NOT_SUPERVISOR' }))

    // Referee reports back -> wakes coordinator via steer relay
    engine.report(ref.sessionId, { status: 'completed', summary: '路线 A 审稿通过（finish=true）', artifacts: ['topics/math-topic/math/STATE.md'] })
    await engine.drain()
    expect(relayed.some(m => m.sessionId === coordBinding.sessionId && m.mode === 'steer' && m.form === 'relay' && m.text.includes('路线 A 审稿通过'))).toBe(true)

    // Coordinator halts all sibling sessions except the winning branch
    const listed = await listTool.execute({}, exec) as { sessions: Array<{ sessionId: string }> }
    expect(listed.sessions.map(s => s.sessionId)).toEqual(expect.arrayContaining([b1.sessionId, b2.sessionId, ref.sessionId]))
    const listRendered = listTool.output.render({}, listed as never) as Array<{ type: string; text: string }>
    expect(listRendered[0]!.text).toContain(`共 ${listed.sessions.length} 个会话`)
    expect(listRendered[0]!.text).toContain(b1.sessionId)
    expect(listRendered[0]!.text).not.toContain('"sessionId"')
    const limited = await listTool.execute({ limit: 1 }, exec) as { sessions: Array<{ sessionId: string }> }
    expect(limited.sessions).toHaveLength(1)
    const stopResult = await stopTool.execute({ stopAllExceptSessionId: b1.sessionId }, exec) as { stopped: string[] }
    expect(stopResult.stopped).toEqual(expect.arrayContaining([b2.sessionId, ref.sessionId]))
    expect(stopResult.stopped).not.toContain(b1.sessionId)
    expect(cancelled).toEqual(expect.arrayContaining([b2.sessionId, ref.sessionId]))

    // Built-in math presets map to the 'idea' nodeKind when their plugin domains are registered
    for (const mathId of ['werden-math', 'werden-math-explorer', 'werden-math-referee'] as const) {
      const off = engine.registerSpecialistDomain({ presetId: mathId, nodeKind: 'idea', promptSection: mathId, tools: [], skills: [] })
      expect(engine.domainFor(ws.agents.get(mathId)!).nodeKind).toBe('idea')
      off()
    }
  } finally {
    await engine.dispose(); await fiber.dispose(); await ctx.fiber.dispose(); rmSync(dataRoot, { recursive: true, force: true })
  }
})
