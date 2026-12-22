import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

/** Real rc.5 Web profile only; the model response is deterministic and offline. */
export async function probeNativeJobDelivery(ctx, cwd) {
  const signal = AbortSignal.timeout(25_000)
  const ws = await ctx.workspaceRegistry.create(cwd)
  const handles = [], unregister = []
  const agents = new Map()
  const pending = new Map()
  const start = agent => {
    const gate = Promise.withResolvers()
    const label = `isolated-${randomUUID()}`
    const jobId = ctx.jobs.start({ owner: agent.id, kind: 'bash', label,
      run: () => ({ cancel: () => gate.resolve({ status: 'killed' }), done: gate.promise }) })
    return { jobId, label, finish: () => gate.resolve({ status: 'completed', result: label }) }
  }
  const rows = agent => agent.session.snapshotEvents()
  const notices = agent => rows(agent).filter(e => e.type === 'user/message' && e.data.source?.kind === 'tool-jobs')
  const awaitUntil = async (description, test) => {
    while (!test()) {
      assert(!signal.aborted, description)
      await delay(20)
    }
  }
  async function make(mode) {
    const id = `isolated-${mode}-${randomUUID()}`
    const plugins = mode === 'none' ? [] : [{ id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs', config: { completionDelivery: mode } }]
    unregister.push(await ctx.agentPresets.register({ id, name: `Isolated ${mode}`, plugins }))
    const sessionId = randomUUID()
    await ctx.sessionController.create({ sessionId, workspaceId: ws.id, agentPreset: id })
    let agent = ctx.agents.get(sessionId)
    if (!agent) {
      const handle = await ctx.agents.resume({ resumeSessionId: sessionId })
      handles.push(handle)
      agent = ctx.agents.get(sessionId)
    }
    assert(agent)
    agents.set(sessionId, agent)
    return agent
  }
  const prompt = agent => ctx.sessionController.prompt({ sessionId: agent.id, requestId: randomUUID(), mode: 'queue', content: [{type:'text',text:'isolated test input'}] }, signal)
  const off = ctx.on('llm/stream', (options, next) => {
    if (!agents.has(options.sessionId)) return next()
    return (async function* () {
      const gate = pending.get(options.sessionId)
      if (gate) { gate.started.resolve(); await gate.release.promise }
      const block = { type: 'text', text: 'Scripted test step complete.' }
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: block.text }
      yield { type: 'block-end', index: 0, block }
      yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  })
  try {
    const absent = await make('none')
    assert.throws(() => start(absent), { code: 'JOB_CONTROLLER_UNAVAILABLE' })
    const wake = await make('wakeup')
    const quiet = await make('quiet')
    const idle = start(wake)
    assert.equal(ctx.jobs.list(quiet.id).some(j => j.id === idle.jobId), false)
    assert.equal(wake.status, 'idle')
    idle.finish()
    await awaitUntil('Idle owner did not receive a completion', () => notices(wake).length === 1 && wake.status === 'idle')
    assert.equal(notices(quiet).length, 0)

    const hold = { started: Promise.withResolvers(), release: Promise.withResolvers() }
    pending.set(wake.id, hold)
    const prompting = prompt(wake)
    await Promise.race([hold.started.promise, delay(7500, undefined, { signal }).then(() => assert.fail('Owner did not become busy'))])
    assert.equal(wake.status, 'running')
    const busy = start(wake)
    busy.finish()
    await awaitUntil('Busy job did not settle', () => rows(wake).some(e => e.type === 'job/settled' && e.data.jobId === busy.jobId))
    assert.equal(notices(wake).length, 1)
    pending.delete(wake.id)
    hold.release.resolve()
    await prompting
    await awaitUntil('Busy owner did not claim next-step completion', () => notices(wake).length === 2 && wake.status === 'idle')

    const deferred = start(quiet)
    const turnCount = () => rows(quiet).filter(e => e.type === 'turn/start').length
    const turns = turnCount()
    deferred.finish()
    await awaitUntil('Quiet job did not settle', () => rows(quiet).some(e => e.type === 'job/settled' && e.data.jobId === deferred.jobId))
    assert.equal(turnCount(), turns)
    assert.equal(notices(quiet).length, 0)
    await prompt(quiet)
    await awaitUntil('Quiet completion was not claimed after ordinary prompt', () => notices(quiet).length === 1)
    assert.equal(notices(absent).length, 0)
    return { model:'scripted', idleWake:true, busyNextStep:true, quietDeferred:true, isolatedOwner:true, absentControllerRejected:true }
  } finally {
    for (const item of pending.values()) item.release.resolve()
    off()
    for (const h of handles.reverse()) await h.dispose()
    for (const dispose of unregister.reverse()) await dispose()
  }
}
