import { expect, it } from 'vitest'
import { createSessionHost } from '../src/host-session.ts'

const signal = new AbortController().signal

it('resumes an unloaded agent, flushes after delivery, and rejects a missing preset', async () => {
  const flushed: string[] = []
  const sent: string[] = []
  const agent = {
    id: 'child',
    inbox: { nextTurn: [] as unknown[], nextStep: [] as unknown[] },
    session: { header: { agentPreset: 'werden-literature' } },
    followup() { sent.push('queue') },
    steer() { sent.push('steer') },
    inject() { sent.push('inject') },
  }
  let loaded = false
  const host = createSessionHost({
    controller: {
      create: async request => request,
      cancel() {},
      events: async () => ({ records: [], hasMore: false }),
      state: async () => ({ queue: [{ id: 'werden:queued' }] }),
    },
    registry: { create: async () => ({ id: 'root' }) },
    agents: {
      get: (id: string) => loaded && id === 'child' ? agent : undefined,
      resume: async () => { loaded = true; return { agent } },
    },
    sessions: { flush: async () => { flushed.push(agent.id); return true } },
  })
  await expect(host.create({ cwd: '/science', sessionId: 'child', agentPreset: 'werden-literature' })).resolves.toMatchObject({ agentPreset: 'werden-literature' })
  expect(loaded).toBe(false)
  expect(await host.admit('child', 'queued', signal)).toBe('present')
  expect(await host.admit('child', 'op-1', signal)).toBe('absent')
  expect(loaded).toBe(true)
  await host.prompt({ sessionId: 'child', requestId: 'op-1', mode: 'steer', form: 'instruction', content: [{ type: 'text', text: '补充' }] }, signal)
  expect(sent).toEqual(['steer'])
  expect(flushed).toEqual(['child'])
  agent.inbox.nextTurn.push({ id: 'werden:op-1', source: { kind: 'werden', form: 'instruction' } })
  expect(await host.admit('child', 'op-1', signal)).toBe('present')
  await expect(host.create({ cwd: '/science', sessionId: 'child', agentPreset: 'other' })).rejects.toMatchObject({ code: 'SESSION_MISMATCH' })
  await expect(host.create({ cwd: '/science', sessionId: 'fresh', agentPreset: 'werden-literature' })).resolves.toMatchObject({ sessionId: 'fresh' })
  const unloaded = createSessionHost({
    controller: { create: async request => request, cancel() {}, events: async () => ({ records: [], hasMore: false }) },
    registry: { create: async () => ({ id: 'root' }) },
    agents: { get: () => undefined },
  })
  await expect(unloaded.prompt({ sessionId: 'missing', requestId: 'op', mode: 'queue', form: 'task', content: [{ type: 'text', text: '任务' }] }, signal)).rejects.toMatchObject({ code: 'SESSION_NOT_LOADED' })
  const unflushed = { ...agent, inbox: { nextTurn: [] as unknown[], nextStep: [] as unknown[] }, followup() { sent.push('queue-without-flush') } }
  const noStore = createSessionHost({
    controller: { create: async request => request, cancel() {}, events: async () => ({ records: [], hasMore: false }) },
    registry: { create: async () => ({ id: 'root' }) },
    agents: { get: () => unflushed },
  })
  await expect(noStore.prompt({ sessionId: 'child', requestId: 'op-2', mode: 'queue', form: 'task', content: [{ type: 'text', text: '任务' }] }, signal)).rejects.toMatchObject({ code: 'SESSION_SCOPE' })
  expect(sent).not.toContain('queue-without-flush')
})

it('treats a stuck history page as unreadable and does not call snapshotEvents', async () => {
  const host = createSessionHost({
    controller: {
      create: async request => request,
      cancel() {},
      events: async () => ({ records: [{ event: { type: 'user/message', data: { content: [{ type: 'text', text: 'x' }] } } }], hasMore: true }),
    },
    registry: { create: async () => ({ id: 'root' }) },
  })
  expect(await host.admit('child', 'op-1', signal)).toBe('unreadable')
  const bare = createSessionHost({
    controller: { create: async request => request, cancel() {} },
    registry: { create: async () => ({ id: 'root' }) },
  })
  expect(await bare.admit('child', 'op-1', signal)).toBe('unreadable')
})

it('marks a flush failure after the inbox write as uncertain', async () => {
  let wrote = false
  const host = createSessionHost({
    controller: { create: async request => request, cancel() {} },
    registry: { create: async () => ({ id: 'root' }) },
    agents: {
      get: () => ({
        id: 'child',
        inbox: { nextTurn: [] as unknown[], nextStep: [] as unknown[] },
        session: { header: { agentPreset: 'werden-literature' } },
        followup() { wrote = true },
        steer() {},
        inject() {},
      }),
    },
    sessions: { flush: async () => { throw new Error('disk') } },
  })
  await expect(host.prompt({ sessionId: 'child', requestId: 'op-3', mode: 'queue', form: 'task', content: [{ type: 'text', text: '任务' }] }, signal)).rejects.toMatchObject({ code: 'DELIVERY_UNCERTAIN' })
  expect(wrote).toBe(true)
})

it('prefers sessionController.resolveAgent over bare agents.resume so cold-resumed specialists keep preset plugins', async () => {
  const sent: string[] = []
  let bareResumeCalls = 0
  let resolveCalls = 0
  const agent = {
    id: 'lit-1',
    inbox: { nextTurn: [] as unknown[], nextStep: [] as unknown[] },
    session: { header: { agentPreset: 'werden-literature' } },
    followup() { sent.push('queue') },
    steer() { sent.push('steer') },
    inject() { sent.push('inject') },
  }
  const host = createSessionHost({
    controller: {
      create: async request => request,
      cancel() {},
      events: async () => ({ records: [], hasMore: false }),
      resolveAgent: async (sessionId: string) => {
        resolveCalls += 1
        if (sessionId === 'lit-1') return { agent }
        if (sessionId === 'missing') return { error: { code: 'session/not-found', message: 'missing' } }
        return { error: { code: 'session/writer-held', message: 'busy' } }
      },
    },
    registry: { create: async () => ({ id: 'root' }) },
    agents: {
      get: () => undefined,
      resume: async () => { bareResumeCalls += 1; return { agent } },
    },
    sessions: { flush: async () => true },
  })

  await host.prompt({ sessionId: 'lit-1', requestId: 'op-10', mode: 'queue', form: 'task', content: [{ type: 'text', text: '调研 tryjuice.ai' }] }, signal)
  expect(resolveCalls).toBe(1)
  expect(bareResumeCalls).toBe(0)
  expect(sent).toEqual(['queue'])

  await expect(host.prompt({ sessionId: 'missing', requestId: 'op-11', mode: 'queue', form: 'task', content: [{ type: 'text', text: 'x' }] }, signal)).rejects.toMatchObject({ code: 'SESSION_NOT_LOADED' })
  await expect(host.prompt({ sessionId: 'busy', requestId: 'op-12', mode: 'queue', form: 'task', content: [{ type: 'text', text: 'x' }] }, signal)).rejects.toMatchObject({ code: 'session/writer-held' })
})

it('reports a missing native session without exposing host-specific errors', async () => {
  const agent = {
    id: 'live',
    inbox: { nextTurn: [] as unknown[], nextStep: [] as unknown[] },
    session: { header: { agentPreset: 'werden-supervisor' } },
    followup() {}, steer() {}, inject() {},
  }
  const host = createSessionHost({
    controller: {
      create: async request => request,
      cancel() {},
      resolveAgent: async (sessionId: string) => sessionId === 'live'
        ? { agent }
        : { error: { code: 'session/not-found', message: 'missing' } },
    },
    registry: { create: async () => ({ id: 'root' }) },
    agents: { get: () => undefined },
  })
  await expect(host.available?.('live', signal)).resolves.toBe(true)
  await expect(host.available?.('missing', signal)).resolves.toBe(false)
})

it('probes controller state when a partial registry only exposes list', async () => {
  const host = createSessionHost({
    controller: { create: async request => request, cancel() {}, state: async () => ({ queue: [] }) },
    registry: { create: async () => ({ id: 'root' }) },
    agents: { list: () => [] } as never,
  })
  await expect(host.available?.('existing', new AbortController().signal)).resolves.toBe(true)
})

it('repairs newly created sessions onto a routable non-cloud model when host catalog.default is unroutable', async () => {
  const selected: Array<{ sessionId: string; provider: string; model: string }> = []
  const host = createSessionHost({
    controller: {
      create: async request => request,
      cancel() {},
      modelCatalog: async () => ({
        default: { provider: 'deepseek-official', model: 'deepseek-flash' },
        routableProviders: ['werden-cloud', 'relay'],
        groups: [
          { id: 'werden-cloud', models: [{ id: 'claude-sonnet-5-5' }] },
          { id: 'relay', models: [{ id: 'auto/gpt-6.3-astra' }] },
        ],
      }),
      selectModel: async input => {
        selected.push(input)
        return { selected: input }
      },
    },
    registry: { create: async () => ({ id: 'root' }) },
  })
  await host.create({ cwd: '/science', sessionId: 'child-exp-1', agentPreset: 'werden-experiment' })
  expect(selected).toEqual([{ sessionId: 'child-exp-1', provider: 'relay', model: 'auto/gpt-6.3-astra' }])
})

it('uses ctx.modelController.catalog for create repair and confirmModel when sessionController has no modelCatalog', async () => {
  const selected: Array<{ sessionId: string; provider: string; model: string }> = []
  let defaultSelection = { provider: 'deepseek-official', model: 'deepseek-flash' }
  const catalog = async () => ({
    default: defaultSelection,
    routableProviders: ['werden-cloud', 'relay'],
    groups: [
      { id: 'werden-cloud', models: [{ id: 'claude-sonnet-5-5' }] },
      { id: 'relay', models: [{ id: 'auto/gpt-6.3-astra' }] },
    ],
  })
  const host = createSessionHost({
    controller: {
      create: async request => request,
      cancel() {},
      selectModel: async input => {
        selected.push(input)
        return { selected: input }
      },
    },
    registry: { create: async () => ({ id: 'root' }) },
    context: { get: (name: string) => name === 'modelController' ? { catalog } : undefined } as never,
  })
  await host.create({ cwd: '/science', sessionId: 'child-exp-mc', agentPreset: 'werden-experiment' })
  expect(selected).toEqual([{ sessionId: 'child-exp-mc', provider: 'relay', model: 'auto/gpt-6.3-astra' }])
  defaultSelection = { provider: 'relay', model: 'auto/gpt-6.3-astra' }
  expect(await host.confirmModel?.({ provider: 'relay', model: 'auto/gpt-6.3-astra' }, signal)).toBe(true)
  expect(await host.confirmModel?.({ provider: 'deepseek-official', model: 'deepseek-flash' }, signal)).toBe(false)
})
