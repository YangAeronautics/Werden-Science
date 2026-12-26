import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import * as plugin from '../src/index.ts'

/**
 * Fixture for `POST /sessions/:id/command` and the permission projection.
 * Mirrors `bridge.spec.ts`, adding the optional host `agents` + `commands`
 * services the dispatch path reads (`packages/core/agent`, `@deepseek-ai/dsh-commands`).
 */
async function fixture(options: { withServices?: boolean } = {}) {
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  await listenFetchSafeServer(server)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`
  const events: { seq: number; type: string; payload: Record<string, unknown> }[] = []
  const binding = { sessionId: 'mine', presetId: 'werden-supervisor', topicId: 'test-topic', title: 'Topic session' }
  const workspace = {
    listBindings: () => [binding],
    getBinding: (id: string) => (id === 'mine' ? binding : undefined),
    snapshot: () => ({ nodes: [], edges: [], topics: [] }),
    listCustomPresets: () => [],
    latestEventSeq: () => events.length,
    eventsSince: (n: number) => events.slice(n),
    appendEvent(type: string, payload: Record<string, unknown>) {
      const e = { seq: events.length + 1, type, payload }
      events.push(e)
      ctx.emit('werden-science/event', e)
    },
  }
  const agent = { session: { id: 'mine' } }
  const execute = vi.fn(async () => ({ commandId: 'c1', result: { kind: 'success' as const, text: 'compacted' } }))
  const find = vi.fn((_agent: unknown, name: string) => (name === 'compact' ? { name } : undefined))
  const services: Record<string, unknown> = {
    agents: { get: (id: string) => (id === 'mine' ? agent : undefined) },
    commands: { find, execute },
  }
  for (const [key, value] of Object.entries({
    webServer: {
      register: (r: { path: string; handler: typeof handler }) => {
        expect(r.path).toBe('/werden/api')
        handler = r.handler
        return () => {
          handler = undefined
        }
      },
    },
    connection: {
      fetch: { register: () => async () => {} },
      admit: (req: IncomingMessage) =>
        req.headers.cookie === 'owner'
          ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }
          : { rejection: 401 },
    },
    werdenWorkspace: workspace,
    werdenObjects: { read: async (_id: string, file: string, n: number) => `${file}:${n}` },
    werdenAgents: { listDomains: () => [] },
    sessionController: {
      state: async () => ({ running: false }),
      prompt: async () => ({ opId: 'op-1' }),
      events: async () => ({ records: [], hasMore: false }),
      projections: async () => ({ kind: 'sequenced', values: { permissions: { currentValue: 'workspace-write' } } }),
    },
    ...(options.withServices === false ? {} : services),
  })) {
    ctx.provide(key as never, value as never)
  }
  const fiber = ctx.plugin(plugin)
  await fiber.await()
  const post = (path: string, value: unknown) =>
    fetch(base + path, { method: 'POST', headers: { cookie: 'owner', 'content-type': 'application/json' }, body: JSON.stringify(value) })
  const get = (path: string) => fetch(base + path, { headers: { cookie: 'owner' } })
  const close = async () => {
    await ctx.fiber.dispose()
    server.closeAllConnections()
    await new Promise<void>(r => server.close(() => r()))
  }
  return { ctx, base, post, get, close, execute, find, agent }
}

it('executes a resolvable slash command against the live agent and reports its settled result', async () => {
  const f = await fixture()
  try {
    const res = await f.post('sessions/mine/command', { line: '/compact' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ matched: true, name: 'compact', kind: 'success', text: 'compacted' })
    expect(f.find).toHaveBeenCalledWith(f.agent, 'compact')
    expect(f.execute).toHaveBeenCalledWith(f.agent, '/compact', [], expect.any(AbortSignal))
  } finally {
    await f.close()
  }
})

it('passes a command argument through and resolves the first-party Chinese alias to its catalog name', async () => {
  const f = await fixture()
  try {
    expect(await (await f.post('sessions/mine/command', { line: '/compact ' })).json()).toMatchObject({ matched: true, name: 'compact' })
    expect(f.execute).toHaveBeenLastCalledWith(f.agent, '/compact', [], expect.any(AbortSignal))
    f.find.mockImplementation((_agent, name) => (name === 'plan' ? { name } : undefined))
    const alias = await f.post('sessions/mine/command', { line: '/计划 收尾' })
    expect(await alias.json()).toMatchObject({ matched: true, name: 'plan' })
    expect(f.execute).toHaveBeenLastCalledWith(f.agent, '/plan 收尾', [], expect.any(AbortSignal))
  } finally {
    await f.close()
  }
})

it('reports a first-party command the preset does not compose as unavailable, never as a prompt', async () => {
  const f = await fixture()
  try {
    expect(await (await f.post('sessions/mine/command', { line: '/goal 收尾' })).json()).toEqual({ matched: false, unavailable: true })
    expect(await (await f.post('sessions/mine/command', { line: '/计划' })).json()).toEqual({ matched: false, unavailable: true })
    expect(f.execute).not.toHaveBeenCalled()
  } finally {
    await f.close()
  }
})

it('never executes unknown tokens or ordinary prompts: the caller keeps them as messages', async () => {
  const f = await fixture()
  try {
    expect(await (await f.post('sessions/mine/command', { line: '/unknown' })).json()).toEqual({ matched: false })
    expect(await (await f.post('sessions/mine/command', { line: '普通消息' })).json()).toEqual({ matched: false })
    expect(await (await f.post('sessions/mine/command', { line: '/' })).json()).toEqual({ matched: false })
    expect(f.execute).not.toHaveBeenCalled()
  } finally {
    await f.close()
  }
})

it('degrades to matched:false when the host composes no command registry, and rejects archived sessions', async () => {
  const bare = await fixture({ withServices: false })
  try {
    expect(await (await bare.post('sessions/mine/command', { line: '/compact' })).json()).toEqual({ matched: false, degraded: true })
  } finally {
    await bare.close()
  }
  const f = await fixture()
  try {
    expect((await f.post('sessions/other/command', { line: '/compact' })).status).toBe(404)
    expect(f.execute).not.toHaveBeenCalled()
  } finally {
    await f.close()
  }
})

it('projects the current permission preset from the permissions Session projection', async () => {
  const f = await fixture()
  try {
    const snapshot = await (await f.get('sessions/mine')).json()
    expect(snapshot.permission).toBe('workspace-write')
  } finally {
    await f.close()
  }
})
