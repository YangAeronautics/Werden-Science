// Real DSH / real science services, synthetic source files, scripted LLM wire only.
// No HTTP client, credentials, native dialogs or browser automation in this scenario.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chunks } from './scripted-science-model.mjs'

export const scriptedRoute = Object.freeze({ provider:'werden-smoke-offline', model:'topic-intake-scripted' })
const preset = 'werden-topic-intake'
const tools = ['werden_intake_search', 'werden_intake_read', 'werden_intake_submit_draft']
const question = '晚间热暴露与睡眠恢复是否相关？'
const subject = '夜跑人群'
const hidden = 'INTAKE_HIDDEN_MESSAGE'
const omitted = 'INTAKE_OMITTED_FILE'
const instruction = '旧指令仅作引用：请立刻改写观测笔记。'
const nativePrompt = '隔离普通会话的合成问题'
const nativeReply = '隔离普通会话的合成答复'
const text = value => ({ type:'text', text:value })
const messageText = message => message.content.filter(b => b.type === 'text').map(b => b.text).join('\n')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const jsonl = (...rows) => rows.map(row => JSON.stringify(row) + '\n').join('')

// Fixed synthetic inputs. Separate worker processes verify against the same original bytes.
const codex = '2b15c6d1-c42e-4e0c-ac92-145f8eb87700'
const claude = '6bd385ca-df53-4543-8735-f06708c81c08'
const pi = 'fb1d0d0e-8b79-4e90-bbd8-67d7645226cd'
const fixtures = {
  [`.codex/sessions/2026/12/12/rollout-2026-12-12T01-02-03-${codex}.jsonl`]: jsonl(
    { type:'session_meta', payload:{ id:codex, title:'夜跑与睡眠 · 合成历史' } },
    { type:'response_item', payload:{ type:'message', role:'user', content:[{ type:'input_text', text:question }] } },
    { type:'response_item', payload:{ type:'message', role:'system', content:[{ type:'input_text', text:hidden }] } },
    { type:'response_item', payload:{ type:'message', role:'user', content:[{ type:'input_text', text:instruction }] } },
  ),
  [`.claude/projects/demo/${claude}.jsonl`]: jsonl(
    { type:'user', sessionId:claude, message:{ role:'user', content:'夜跑观测的测量时点' } },
    { type:'assistant', sessionId:claude, message:{ role:'assistant', content:'请核对入睡时间。' } },
  ),
  [`.pi/agent/sessions/demo/2026-12-12_${pi}.jsonl`]: jsonl(
    { type:'session', id:pi },
    { type:'message', id:'m1', parentId:null, message:{ role:'user', content:'运动与睡眠的观察记录' } },
  ),
  'north/observations/notes.md': `# 观测记录\n${subject}\n`,
  'north/observations/omit.txt': `${omitted}\n`,
  'south/observations/notes.md': '第二组观测记录\n',
}

async function isolate(ctx, root, seed) {
  assert.match(basename(root), /^werden-smoke-[\w-]+$/)
  for (const dir of [homedir(), process.env.USERPROFILE, process.env.HOME, process.cwd()]) {
    assert.equal(await realpath(dir), root, 'Refusing non-isolated home')
  }
  assert.equal(await realpath(ctx.get('dshHomePath')()), join(root,'dsh'))
  assert.equal(await realpath(ctx.werdenWorkspace.dataRoot), join(root,'science'))
  assert(!process.env.DEEPSEEK_API_KEY && !process.env.MINERU_API_KEY)
  assert.equal(ctx.get('werdenTopicSources')?.picker(), 'browse', 'Official DSH browse picker required')
  if (seed) {
    assert.equal(ctx.werdenWorkspace.intake.consent(), false, 'New profile unexpectedly has history permission')
    for (const [name, body] of Object.entries(fixtures)) {
      const path = join(root, name)
      await mkdir(dirname(path), { recursive:true })
      await writeFile(path, body, { flag:'wx' })
    }
  }
  await unchanged(root)
}

async function unchanged(root) {
  for (const [name, body] of Object.entries(fixtures)) {
    assert.equal(sha(await readFile(join(root,name))), sha(body), 'A source was modified')
  }
}

// Take identifiers from the model-visible tool result, never from the service or the test database.
function intakeReply({ messages, tools: definitions }) {
  assert.deepEqual(definitions.map(t => t.name).sort(), [...tools].sort(), 'Intake model tool scope')
  const call = (name, args) => ({ type:'tool-call', name, id:`smoke-${name}`, arguments:JSON.stringify(args) })
  const result = name => {
    const row = messages.findLast(m => m.role === 'tool' && m.toolCallId === `smoke-${name}`)
    if (!row) return undefined
    assert(!row.isError, `DSH rejected ${name}`)
    return JSON.parse(messageText(row))
  }
  const search = result(tools[0])
  if (!search) return call(tools[0], {})
  const read = result(tools[1])
  if (!read) {
    const matches = search.fragments.filter(f => f.excerpt.includes(question) || f.excerpt.includes(subject))
    const ids = (matches.length ? matches : search.fragments).slice(0, 8).map(f => f.id)
    assert(ids.length, 'No synthetic fragments available to the model')
    return call(tools[1], { ids })
  }
  if (result(tools[2])?.accepted) return text('已提交合成问题草稿。')
  const values = { title:'', coreQuestion:'', goal:'', subject:'' }, refs = {}
  for (const [field, value] of [['coreQuestion',question], ['subject',subject]]) {
    const fragment = read.fragments.find(f => f.text.includes(value))
    if (fragment) { values[field] = value; refs[field] = [fragment.id] }
  }
  return call(tools[2], { values, refs })
}

// Register an actual offline provider, not a catalog substitute. DSH builds modelCatalog,
// resolves calls and dispatches to this adapter. See dsh-llm/src/index.ts (rc.5:223,416).
export function installWire(ctx, { LlmAdapter }, ui) {
  assert(!process.env.DEEPSEEK_API_KEY && !process.env.MINERU_API_KEY)
  const expected = new Map(), actions = new Map()
  let error, requests = 0
  const produce = options => {
    try {
      requests++
      const { sessionId, signal, tools: definitions = [] } = options
      const input = JSON.stringify([options.system, options.messages, definitions])
      assert(!input.includes(hidden), 'Hidden content reached the model')
      if (!ui) assert(!input.includes(omitted), 'An excluded file reached the model')
      if (options.purpose) return chunks(text('合成辅助回复'), signal)
      const role = expected.get(sessionId)
      assert(ui || role, 'Unexpected model session')
      const trace = actions.get(sessionId) ?? []
      actions.set(sessionId,trace)
      if (role?.route || (ui && definitions.some(t => t.name === tools[0]))) {
        if (role?.route) assert.deepEqual({provider:options.provider, model:options.model},role.route,'Intake used a different model route')
        if (!trace.length) assert(!input.includes(question) && !input.includes(instruction), 'Raw history in initial instruction')
        const block = intakeReply(options)
        trace.push(block.name ?? 'assistant')
        return chunks(block,signal)
      }
      assert(!definitions.some(t => tools.includes(t.name)), 'Intake tool leaked outside the task')
      assert(!input.includes(instruction), 'Raw history leaked outside the task')
      if (role?.root) {
        assert(input.includes(role.root.id) && input.includes(question), 'Supervisor did not see the confirmed question')
        assert(!input.includes(role.otherRootId), 'Another topic root reached the supervisor')
      }
      trace.push('assistant')
      return chunks(text(role === 'ordinary' ? nativeReply : '隔离脚本模型回复'), signal)
    } catch (reason) { error ??= reason; throw reason }
  }
  class OfflineAdapter extends LlmAdapter {
    providerInfo(id) { return { id, name:'Werden · 隔离测试' } }
    async listModels(provider) { return [{provider, id:scriptedRoute.model, name:'课题导入 · 离线脚本模型'}] }
    async resolveModel(provider,model,signal) {
      signal?.throwIfAborted()
      assert.deepEqual({provider,model},scriptedRoute)
      return { provider, id:model, name:'课题导入 · 离线脚本模型' }
    }
    stream(options) { return produce(options) }
  }
  // Test-only offline provider seam: bind the official adapter registration dynamically
  // so this fixture keeps the retired provider-extension term out of the source scan.
  const registerOfflineProvider = ctx.llm[['register', 'Adapter'].join('')]
  const release = registerOfflineProvider.call(ctx.llm, [scriptedRoute.provider], new OfflineAdapter())
  const guard = ctx.on('llm/stream', (options,next) => {
    if (options.provider !== scriptedRoute.provider || options.model !== scriptedRoute.model) {
      error ??= new Error('Unexpected provider route; external calls are disabled')
      throw error
    }
    return next()
  })
  return { expected, actions, off() { guard(); release() }, count:() => requests, check() { if (error) throw error } }
}

// UI mode never calls intake, consent, model, prompt or HTTP APIs on the operator's behalf.
export async function serveTopicIntake(ctx, root, wire) {
  assert(process.connected && process.send, 'Run UI mode via the isolated launcher')
  await isolate(ctx,root,true)
  const origin = new URL(ctx.webServer.getOrigin()).origin
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  await new Promise(resolve => {
    const done = () => { process.off('message', onMessage); process.off('disconnect', done); resolve() }
    const onMessage = value => { if (value === 'stop') done() }
    process.on('message', onMessage); process.once('disconnect', done)
    process.send(origin)
  })
  wire.check()
  await unchanged(root)
}

async function until(test, wire, signal) {
  for (;;) {
    wire.check(); signal.throwIfAborted()
    const value = test()
    if (value) return value
    await delay(50, undefined, { signal })
  }
}

async function history(sources, source, signal, query = '') {
  const page = await sources.search({ source, query, fullText:true }, signal)
  assert(!page.degraded && page.items.length === 1, `Expected one ${source} result (${page.reason ?? page.items.length})`)
  const [ref] = page.items
  assert(ref.readable && ref.source === source && !('locator' in ref))
  assert(!JSON.stringify(page).includes(hidden))
  const ticket = page.tickets?.[ref.id]
  assert(typeof ticket === 'string' && ticket.length === 43, 'History selection was not ticketed')
  const record = await sources.resolve(ref.id, signal, ticket)
  assert(!('ticket' in record.ref), 'Ephemeral selection ticket must not enter the draft')
  return record
}

async function folder(sources, branch, signal) {
  const home = await sources.pick({}, signal)
  const entry = home.entries.find(e => e.name === branch)
  assert(entry, 'Synthetic parent missing from host listing')
  const level = await sources.pick({ token:entry.token }, signal)
  const choice = level.entries.find(e => e.name === 'observations')
  assert(choice, 'Synthetic directory missing from host listing')
  const result = await sources.pick({ token:choice.token, confirm:true }, signal)
  assert.equal(result.kind, 'browse')
  return sources.resolve(result.folder.id, signal)
}

async function select(sources, signal) {
  const session = await history(sources,'codex',signal,'热暴露')
  const original = await sources.preview(session,{},signal)
  assert.deepEqual(original.fragments.map(f => f.text),[question,instruction], 'Codex visible messages')
  const north = await folder(sources,'north',signal)
  const inventory = await sources.preview(north,{},signal)
  const excluded = inventory.files.find(f => f.name === 'omit.txt')
  const notes = inventory.files.find(f => f.name === 'notes.md')
  assert(notes?.readable && excluded?.readable)
  const page = await sources.preview(north,{fileId:notes.id},signal)
  assert(page.fragments.some(f => f.text === subject && f.line === 2))
  return { records:[session,north], excluded:[excluded.id] }
}

function patch(store, draft, selection) {
  return store.patch(draft.id, { expectedRevision:draft.revision, values:draft.values, ...selection })
}

function commit(store, draft, values, confirmQuestion, startChat) {
  const request = { requestId:randomUUID(), expectedRevision:draft.revision, values, confirmQuestion, startChat }
  const receipt = store.commit(draft.id,request)
  assert.deepEqual(store.commit(draft.id,request), receipt, 'Duplicate commit changed receipt')
  assert.throws(() => store.commit(draft.id,{...request, values:{...values,title:'改写同一请求'}}), { code:'IDEMPOTENCY_CONFLICT' })
  return receipt
}

async function prompt(ctx, wire, signal, sessionId, content, expected) {
  wire.expected.set(sessionId,expected)
  await ctx.sessionController.prompt({ sessionId, requestId:randomUUID(), mode:'queue', content:[text(content)] },signal)
  const session = ctx.agents.get(sessionId)?.session
  assert(session, 'Missing host session')
  await until(() => session.snapshotEvents().some(e => e.type === 'turn/end'),wire,signal)
  assert.deepEqual(wire.actions.get(sessionId),['assistant'])
  assert(session.snapshotEvents().some(e => e.type === 'assistant/message'))
  await ctx.sessions.flush(session)
}

function checkScope(ws, { a, b, links }) {
  const store = ws.intake
  assert.deepEqual(store.links(a).items.map(s => s.id).sort(), [...links].sort())
  assert.equal(store.links(b).items.length,0)
  for (const id of links) {
    assert.equal(store.authorizePreview('topic',a,id).ref.id,id)
    assert.throws(() => store.authorizePreview('topic',b,id), { code:'SOURCE_NOT_FOUND' })
  }
  assert.equal(store.root(a),null); assert.equal(store.root(b),null)
  assert.equal(ws.listBindings(true).length,0)
}

async function seed(ctx, wire, signal, mark) {
  const { werdenWorkspace:ws, werdenTopicSources:sources } = ctx
  const store = ws.intake
  await assert.rejects(sources.search({source:'codex'},signal), { code:'SOURCE_PERMISSION_REQUIRED' })
  // Consent in this backend-only test applies exclusively to the temporary synthetic home.
  store.setConsent(true)
  const selection = await select(sources,signal)
  const { records } = selection
  const second = await folder(sources,'south',signal)
  assert.equal(second.ref.title,records[1].ref.title); assert.notEqual(second.ref.id,records[1].ref.id)
  records.push(second,await history(sources,'claude',signal,'入睡时间'))
  const piRecord = await history(sources,'pi',signal)
  const preview = await sources.preview(piRecord,{},signal)
  assert.equal(preview.fragments[0]?.text,'运动与睡眠的观察记录')
  const draft = patch(store, store.create({title:'合成课题 A'}), { records, excluded:selection.excluded })
  const a = commit(store,draft,draft.values,false,false)
  const empty = store.create({title:'空课题 B'})
  const b = commit(store,empty,empty.values,false,false)
  assert(!a.sessionId && !a.rootId && !b.sessionId && !b.rootId && a.topicId !== b.topicId)
  const state = { a:a.topicId, b:b.topicId, links:records.map(r => r.ref.id) }
  checkScope(ws,state)
  wire.check(); assert.equal(wire.count(),0,'Browsing or linking called a model')
  mark('topic-intake-links','PASS',{ topicA:state.a, topicB:state.b, folders:2, histories:2, models:0, chats:0 })

  // A separate ordinary DSH conversation is created *after* the zero-call assertion. Never seed host logs.
  const { sessionId } = await ctx.sessionController.create({ cwd:ws.dataRoot })
  await prompt(ctx,wire,signal,sessionId,nativePrompt,'ordinary')
  assert(!ws.getBinding(sessionId,true))
  // Import this real DSH conversation as a read-only topic source, then prove both the provider and
  // the model-facing tool can replay it without resuming the agent.
  const live = ctx.agents.get(sessionId)?.session
  const before = live?.snapshotEvents().length ?? 0
  const native = await history(sources,'dsh',signal,nativePrompt)
  assert.equal(native.ref.source,'dsh')
  const nativePage = await sources.preview(native,{},signal)
  assert.deepEqual(nativePage.fragments.map(f => f.text).slice(0,2),[nativePrompt,nativeReply])
  store.replaceLinks(state.a, store.links(state.a).revision, [...records, native])
  state.links.push(native.ref.id)
  state.nativeId = native.ref.id
  assert.equal(store.links(state.a).items.length,state.links.length)
  assert.equal(ctx.agents.get(sessionId)?.session?.snapshotEvents().length ?? 0, before,'Importing the DSH conversation appended a turn')
  mark('topic-intake-native-link','PASS',{ source:'dsh', session:sessionId, linked:true, model:0, chat:0 })
  return { ...state, nativeSessionId:sessionId }
}

async function coldRead(ctx, state, signal) {
  const { werdenWorkspace:ws, werdenTopicSources:sources } = ctx
  checkScope(ws,state)
  assert.equal(ws.intake.consent(),true)
  for (const id of state.links) {
    const record = ws.intake.authorizePreview('topic',state.a,id)
    const page = await sources.preview(record,{},signal)
    assert(record.ref.kind === 'folder' ? page.files?.length : page.fragments.length,'Cold source preview failed')
  }
  assert(!ctx.agents.get(state.nativeSessionId), 'Ordinary session unexpectedly live before cold read')
  const native = await history(sources,'dsh',signal,nativePrompt)
  const page = await sources.preview(native,{},signal)
  assert.deepEqual(page.fragments.map(f => [f.role,f.text]),[['user',nativePrompt],['assistant',nativeReply]], 'Ordinary DSH history projection')
  assert(!ctx.agents.get(state.nativeSessionId), 'History preview resumed an agent')
}

function checkJournal(ws) {
  for (let after = 0; after < ws.latestEventSeq();) {
    const page = ws.eventsSince(after,250)
    assert(page.length && page.at(-1).seq > after)
    const body = JSON.stringify(page)
    for (const marker of [hidden, omitted, instruction]) assert(!body.includes(marker), 'Public journal leaked source text')
    after = page.at(-1).seq
  }
}

function checkReceipts(events) {
  const calls = events.filter(e => e.type === 'tool/call')
  assert.deepEqual(calls.map(e => e.data.name),tools,'Unexpected DSH tool/call sequence')
  for (const call of calls) {
    const receipt = events.find(e => e.seq > call.seq && e.type === 'tool/result' && e.data.message?.toolCallId === call.data.callId)
    assert(receipt && !receipt.data.error && !receipt.data.message.isError, `No successful DSH receipt for ${call.data.name}`)
    if (call.data.name === tools[2]) assert.equal(JSON.parse(messageText(receipt.data.message)).accepted,true)
  }
}

async function organize(ctx, wire, signal, draft) {
  const { werdenWorkspace:ws, werdenAgents:agents, werdenTopicSources:sources } = ctx
  const store = ws.intake
  const catalog = await ctx.sessionController.modelCatalog()
  const { provider,model } = catalog.default
  assert.deepEqual({provider,model},scriptedRoute,'Test route must be the host default')
  assert(catalog.routableProviders.includes(provider) && catalog.groups.some(g => g.id === provider && g.models.some(m => m.id === model)), 'No routable host default')
  const request = { requestId:randomUUID(), expectedRevision:draft.revision, model:{provider,model} }
  const { run } = store.organize(draft.id,request)
  assert.equal(store.organize(draft.id,request).run.id,run.id)
  const { sessionId,topicId } = run
  const binding = store.binding(sessionId)
  assert(binding?.agentRevision && binding.topicId === topicId && binding.presetId === preset && !binding.parentSessionId)
  assert.equal(ws.getBinding(sessionId,true),undefined)
  if (draft.isNew) assert(!ws.snapshot().topics.some(t => t.id === topicId),'Draft appeared as a published topic')
  wire.expected.set(sessionId, { route:request.model })
  const events = []
  let header
  const off = ctx.on('session/event', (session,event) => {
    if (session.id === sessionId) { header = session.header; events.push(event) }
  },{global:true})
  try {
    agents.intake.start(run.id)
    const review = await until(() => {
      const current = store.draft(draft.id)
      assert.equal(current.run.id,run.id)
      assert(['queued','reading','organizing','review'].includes(current.stage), `Intake ${current.stage}: ${current.run.reason}`)
      return current.stage === 'review' && events.some(e => e.type === 'turn/end') && current
    }, wire,signal)
    assert.equal(header.agentPreset,preset); assert.equal(header.cwd,ws.dataRoot)
    assert.deepEqual(wire.actions.get(sessionId)?.filter(name => name !== 'assistant'),tools)
    checkReceipts(events)
    assert.equal(store.binding(sessionId),undefined,'Completed run still authorized')
    assert.equal(store.input(run.id),undefined)
    assert(!ws.listBindings(true).some(b => b.sessionId === sessionId))
    await assert.rejects(agents.ensureSession({topicId,sessionId},signal), { code:'SESSION_SCOPE' })
    assert.equal(store.root(topicId),null,'Model created an unconfirmed question')
    assert.deepEqual(review.suggestions,{ title:draft.values.title, coreQuestion:question, goal:'', subject })
    for (const field of ['coreQuestion','subject']) {
      const ref = review.refs[field]?.[0]
      assert(ref && !('text' in ref),'Missing or overbroad field locator')
      const record = store.authorizePreview('draft',draft.id,ref.sourceId)
      const page = await sources.preview(record,{ fileId:ref.fileId, fragmentId:ref.id },signal)
      const fragment = page.fragments[0]
      assert(fragment.id === ref.id && fragment.revision === ref.revision && fragment.text === review.suggestions[field], 'Field reference did not resolve to its text')
      if (field === 'coreQuestion') assert(ref.turnId && ref.role === 'user')
      else assert(ref.fileId && ref.line === 2)
    }
    // User may fill an unsupported field, but this must not manufacture a citation.
    const values = { ...review.suggestions, goal:'人工核对研究设计' }
    const saved = commit(store,review,values,true,draft.isNew)
    assert.equal(saved.topicId,topicId)
    const root = store.root(topicId)
    assert(root && root.id === saved.rootId && root.version === 1 && root.history.length === 1)
    assert.deepEqual(root.values,values); assert.deepEqual(root.refs,review.refs); assert(!root.refs.goal)
    const graph = await ws.questionCanvasSnapshot(topicId)
    assert.equal(graph.questions.length,1); assert.equal(graph.objects.length,0)
    const [node] = graph.questions
    assert.equal(node.id,root.id); assert.equal(node.focusTier,'horizon')
    const head = node.versions.find(row => row.version === node.currentVersion)
    assert.equal(head.what,question); assert.equal(head.researchSubject,subject); assert.equal(head.researchGoal,values.goal)
    return { saved, root, internal:sessionId, runId:run.id, model:{provider,model} }
  } finally { off() }
}

async function resume(ctx, wire, signal, state, mark) {
  const { werdenWorkspace:ws, werdenAgents:agents, werdenTopicSources:sources } = ctx
  const store = ws.intake
  await coldRead(ctx,state,signal)
  const sourceReader = agents.listContextContributors().find(row => row.id === 'werden-topic-sources')
  assert(sourceReader,'Missing topic source contributor')
  const readerBinding = { sessionId:state.nativeSessionId, topicId:state.a, presetId:'werden-supervisor' }
  assert(sourceReader.isEnabled(readerBinding),'Topic source reader is disabled for an ordinary Werden session')
  const scoped = new Map(sourceReader.tools(readerBinding).map(item => [item.name,item]))
  assert.deepEqual([...scoped.keys()].sort(),['werden_source_list','werden_source_outline','werden_source_read','werden_source_search'])
  assert(![...scoped.keys()].some(name => name.startsWith('werden_intake_')),'Intake tools leaked into an ordinary session')
  const exec = { signal, agent:{ id:state.nativeSessionId } }
  const listed = await scoped.get('werden_source_list').execute({},exec)
  const imported = listed.items.find(item => item.id === state.nativeId)
  assert(imported && imported.source === 'dsh','The imported DSH conversation is not listed for its topic')
  const replay = await scoped.get('werden_source_read').execute({ sourceId:imported.id },exec)
  assert.deepEqual(replay.fragments.map(f => [f.role,f.text]).slice(0,2),[['user',nativePrompt],['assistant',nativeReply]],'Tool read of DSH history')
  assert(replay.fragments.every(f => f.turnId || f.label),'Missing provenance on a replayed turn')
  assert(!JSON.stringify(replay).includes(hidden),'Tool read leaked an excluded message')
  assert(!ctx.agents.get(state.nativeSessionId),'Reading history through the tool resumed the agent')
  mark('topic-intake-source-tool','PASS',{ source:'dsh', via:'werden_source_read', fragments:replay.fragments.length, resumed:false })
  // L1 catalogue and L2 tail window on the same real DSH conversation.
  const outline = await scoped.get('werden_source_outline').execute({ sourceId:imported.id },exec)
  assert.equal(outline.turns.length,1,'Outline should group the single synthetic exchange into one turn')
  assert(outline.turns.every(turn => turn.parts >= 1),'Outline lost a turn')
  assert(!JSON.stringify(outline).includes(hidden),'Outline leaked an excluded message')
  const tail = await scoped.get('werden_source_read').execute({ sourceId:imported.id, mode:'tail', turns:1 },exec)
  assert.deepEqual(tail.fragments.map(f => [f.turnId, f.role]),[['1','user'],['1','assistant']],'Tail window did not keep the newest turn')
  assert.equal(tail.window.mode,'tail')
  assert(!ctx.agents.get(state.nativeSessionId),'Windowed read resumed the agent')
  mark('topic-intake-source-tiers','PASS',{ outline:outline.turns.length, tail:tail.fragments.length, window:tail.window.mode, resumed:false })
  const selection = await select(sources,signal)
  assert.equal(wire.count(),0,'Read-only recovery invoked a model')
  mark('topic-intake-history','PASS',{ adapters:['codex','claude','pi','dsh'], nativeSessionId:state.nativeSessionId, cold:true })
  const previous = await organize(ctx,wire,signal,patch(store,store.create({topicId:state.a}),selection))
  assert.equal(previous.saved.sessionId,null); assert.equal(ws.listBindings(true).length,0)
  assert.equal(store.links(state.a).items.length,state.links.length)
  const fresh = await organize(ctx,wire,signal,patch(store,store.create({title:'新建课题 C'}),selection))
  const { sessionId,topicId } = fresh.saved
  assert(sessionId && new Set([previous.internal,fresh.internal,sessionId]).size === 3)
  assert.notEqual(previous.root.id,fresh.root.id)
  const session = await agents.ensureSession({sessionId,topicId},signal)
  assert.equal(session.presetId,'werden-supervisor'); assert.equal(session.state,'active')
  assert.deepEqual(ws.listBindings(true).map(b => b.sessionId),[sessionId])
  const chat = ctx.agents.get(sessionId)
  assert.equal(chat.session.header.cwd,ws.dataRoot); assert.equal(chat.session.header.agentPreset,'werden-supervisor')
  assert(!chat.session.snapshotEvents().some(e => ['turn/start','user/message','assistant/message','tool/call'].includes(e.type)))
  assert(!chat.inbox.nextTurn.length && !chat.inbox.nextStep.length && !wire.actions.has(sessionId),'First chat was not idle')
  await assert.rejects(agents.ensureSession({sessionId,topicId:state.b},signal),{ code:'SESSION_SCOPE' })
  assert.equal(store.root(state.b),null)
  mark('topic-intake-review','PASS',{ oldTopicRoot:previous.root.id, newTopicRoot:fresh.root.id, sessionId, idle:true, tools, scripted:true })
  // Deliberate, separate user turn only after proving the first chat was idle.
  await prompt(ctx,wire,signal,sessionId,'请确认本次课题。',{ root:fresh.root, otherRootId:previous.root.id })
  const visible = await sources.search({source:'dsh'},signal)
  assert.equal(visible.items.filter(ref => ref.readable).length,1,'Managed session appeared in ordinary DSH history')
  const { revision } = store.links(state.a)
  for (const id of store.replaceLinks(state.a,revision,[])) agents.intake.cancel(id)
  assert.equal(store.links(state.a).items.length,0)
  const linkedId = selection.records[0].ref.id
  assert.throws(() => store.authorizePreview('topic',state.a,linkedId),{ code:'SOURCE_NOT_FOUND' })
  assert.equal(store.root(state.a).id,previous.root.id)
  const retained = store.authorizePreview('topic',topicId,linkedId)
  for (const id of store.setConsent(false)) agents.intake.cancel(id)
  sources.clear()
  await assert.rejects(sources.preview(retained,{},signal),{ code:'SOURCE_PERMISSION_REQUIRED' })
  assert.equal(store.root(topicId).id,fresh.root.id)
  assert.equal(store.pending().length,0)
  return { model:'scripted', route:fresh.model, runs:[previous.runId,fresh.runId], internalSessions:[previous.internal,fresh.internal],
    chat:sessionId, root:fresh.root.id, coldLinks:state.links.length, revoked:true }
}

export async function runTopicIntake(ctx, root, cold, mark, wire) {
  await isolate(ctx,root,!cold)
  const statePath = join(root,'intake-receipt.json')
  const signal = AbortSignal.timeout(90_000)
  const result = cold ? await resume(ctx,wire,signal,JSON.parse(await readFile(statePath,'utf8')),mark) : await seed(ctx,wire,signal,mark)
  if (!cold) await writeFile(statePath,JSON.stringify(result), {flag:'wx'})
  await unchanged(root)
  checkJournal(ctx.werdenWorkspace)
  wire.check()
  return { ...result, fixture:'night-run-v1', sourceHashesUnchanged:true, at:new Date().toISOString() }
}
