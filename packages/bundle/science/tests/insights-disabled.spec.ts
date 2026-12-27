import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { Context } from '@deepseek-ai/cordis'
import * as agents from '@werden-science/dsh-agents'
import * as bridge from '@werden-science/dsh-bridge'
import * as insights from '@werden-science/dsh-insights'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'

it('keeps the workbench and prompts working without insights, then exposes only owner diagnostics while mounted', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-insights-toggle-'))
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
  await listenFetchSafeServer(server)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`
  ctx.provide('webServer', { register: (route: { handler: typeof handler }) => {
    handler = route.handler
    return () => { handler = undefined }
  } } as never)
  ctx.provide('connection', {
    fetch: { register: () => async () => {} },
    admit: (req: IncomingMessage) => req.headers.cookie === 'owner'
      ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } } : { rejection: 403 },
  } as never)
  ctx.provide('workspaceRegistry', { create: async () => ({ id: 'insights-test-workspace' }) } as never)
  ctx.provide('sessionController', {
    prompt: async () => ({ accepted: true }),
    events: async () => ({ cursor: -1, records: [], hasMore: false }),
  } as never)
  const request = (route: string, data?: unknown, owner = true) => fetch(base + route, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { ...(owner ? { cookie: 'owner' } : {}), ...(data === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  })
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    await ctx.plugin(bridge).await()
    ctx.werdenWorkspace.upsertTopic({ id: 't1', slug: 'topic-test', title: 'PRIVATE_TOPIC', phase: 'surveying', updatedAt: Date.now() })
    ctx.werdenWorkspace.bindSession({ sessionId: 's1', topicId: 't1', presetId: 'werden-supervisor', title: 'private', state: 'active' })
    expect((await request('snapshot')).status).toBe(200)
    expect((await request('sessions/s1/prompt', { text: 'hello' })).status).toBe(200)
    const unavailable = await request('insights/traces')
    expect(unavailable.status).toBe(503)
    expect(await unavailable.json()).toMatchObject({ code: 'INSIGHTS_UNAVAILABLE' })
    const fiber = ctx.plugin(insights)
    await fiber.await()
    expect((await request('insights/settings', undefined, false)).status).toBe(403)
    expect((await request('insights/stats?days=-1')).status).toBe(400)
    expect(await (await request('insights/settings')).json()).toMatchObject({ settings: { captureReasoning: true, toolPayloadBytes: 16384 } })
    expect(await (await request('insights/export', { mode: 'anonymous' })).json()).toMatchObject({ format: 'jsonl', truncated: false })
    expect((await request('insights/export', { mode: 'raw' })).status).toBe(400)
    await fiber.dispose()
    expect((await request('insights/traces')).status).toBe(503)
    expect((await request('snapshot')).status).toBe(200)
  } finally {
    await ctx.fiber.dispose()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(root, { recursive: true, force: true })
  }
})
