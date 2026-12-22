import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import type { ServerResponse } from 'node:http'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { projectTurns } from '../src/turn-projector.ts'
import { serveWorkspaceFiles } from '../src/workspace-files.ts'

function makeMockResponse() {
  let statusCode = 0
  let resHeaders: Record<string, string | number> = {}
  const chunks: Buffer[] = []
  const stream = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      cb()
    },
  })
  const res = Object.assign(stream, {
    headersSent: false,
    writeHead(status: number, hdrs: Record<string, string | number>) {
      statusCode = status
      resHeaders = hdrs
      res.headersSent = true
      return res
    },
  }) as unknown as ServerResponse
  return {
    res,
    get status() { return statusCode },
    get headers() { return resHeaders },
    get body() { return Buffer.concat(chunks) },
  }
}

describe('workspace/image inline serving & supervisor subagent deliverable rollup', () => {
  let root: string
  let ctx: Context
  let ws: workspace.WerdenWorkspaceService

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'werden-bridge-img-'))
    ctx = new Context()
    await ctx.plugin(workspace, { dataRoot: root }).await()
    ws = ctx.werdenWorkspace
  })

  afterEach(async () => {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('serves allowed workspace PNG/SVG images inline with safe headers and blocks non-images or .werden paths', async () => {
    const imgDir = join(root, 'topics', 'demo-topic', 'work', 'figures')
    mkdirSync(imgDir, { recursive: true })
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    writeFileSync(join(imgDir, 'forest.png'), pngBytes)
    writeFileSync(join(imgDir, 'timeline.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8')
    writeFileSync(join(imgDir, 'secret.dta'), 'raw-microdata', 'utf8')
    const signal = new AbortController().signal

    // 1. Relative PNG serves inline with image/png
    const pngRes = makeMockResponse()
    const handledPng = await serveWorkspaceFiles(ws, 'workspace/image', new URLSearchParams({ path: 'topics/demo-topic/work/figures/forest.png' }), pngRes.res, signal)
    expect(handledPng).toBe(true)
    expect(pngRes.status).toBe(200)
    expect(pngRes.headers['Content-Type']).toBe('image/png')
    expect(pngRes.headers['Content-Disposition']).toBe('inline')
    expect(pngRes.body).toEqual(pngBytes)

    // 2. Absolute path inside dataRoot normalizes cleanly for SVG with strict CSP
    const svgRes = makeMockResponse()
    await serveWorkspaceFiles(ws, 'workspace/image', new URLSearchParams({ path: join(imgDir, 'timeline.svg') }), svgRes.res, signal)
    expect(svgRes.status).toBe(200)
    expect(svgRes.headers['Content-Type']).toBe('image/svg+xml')
    expect(String(svgRes.headers['Content-Security-Policy'])).toContain("default-src 'none'")

    // 3. Non-image (.dta) returns 415 UNSUPPORTED_IMAGE
    const dtaRes = makeMockResponse()
    await serveWorkspaceFiles(ws, 'workspace/image', new URLSearchParams({ path: 'topics/demo-topic/work/figures/secret.dta' }), dtaRes.res, signal)
    expect(dtaRes.status).toBe(415)

    // 4. Protected .werden/ path returns 403 FORBIDDEN_PATH
    const dotRes = makeMockResponse()
    await serveWorkspaceFiles(ws, 'workspace/image', new URLSearchParams({ path: '.werden/manifest.png' }), dotRes.res, signal)
    expect(dotRes.status).toBe(403)
  })

  it('rolls up child subagent Object & file artifacts into the supervisor final turn deliverables sorted Objects-first', async () => {
    ws.upsertTopic({ id: 't-med', title: '医学测试', slug: 'med-test', phase: 'experimenting', updatedAt: 1 })
    const figObj = await ws.createObject('figure', 't-med', { title: '图 3：HR 森林图 + RD' })
    const tabObj = await ws.createObject('table', 't-med', { title: 'Table 1：基线特征表' })

    const relayText = JSON.stringify({
      status: 'completed',
      agentName: '科研绘图',
      summary: '已生成 3 张医学队列专图与 Table 1。',
      artifacts: [
        `werden:figure/${figObj.id}`,
        `werden:table/${tabObj.id}`,
        'topics/med-test/work/figures/fig3_forest_rd.png',
      ],
    })
    const projectorWs = {
      dataRoot: ws.dataRoot,
      snapshot: (tid?: string) => ws.snapshot(tid),
      objectDetailPlacement: (id: string, tid: string) => ws.objectDetailPlacement(id, tid),
      getOperation: (id: string) =>
        id === 'op-relay-1'
          ? { id, kind: 'relay', payload: { sessionId: 's-sup', source: 's-fig', text: relayText } }
          : undefined,
    }

    const projected = projectTurns(
      [
        { event: { seq: 1, type: 'user/message', data: { content: [{ type: 'text', text: '请汇总本轮医学队列结果' }] } } },
        {
          event: {
            seq: 2,
            type: 'user/message',
            data: {
              id: 'werden:op-relay-1',
              source: { kind: 'werden', form: 'relay' },
              content: [{ type: 'text', text: relayText }],
            },
          },
        },
        {
          event: {
            seq: 3,
            type: 'assistant/message',
            data: { content: [{ type: 'text', text: '本轮已完成全部建模与绘图，结果见下方交付产物。' }] },
          },
        },
        { event: { seq: 4, type: 'turn/end', data: {} } },
      ],
      't-med',
      { sessionId: 's-sup', workspace: projectorWs as never },
    )

    const finalAssistant = [...projected].reverse().find(m => m.role === 'assistant')
    expect(finalAssistant?.deliverables?.map(d => d.address ?? d.path)).toEqual([
      `werden:figure/${figObj.id}`,
      `werden:table/${tabObj.id}`,
      'topics/med-test/work/figures/fig3_forest_rd.png',
    ])
    expect(finalAssistant?.deliverables?.[0]).toMatchObject({
      kind: 'file',
      origin: 'object',
      title: '图 3：HR 森林图 + RD',
      summary: '来自 科研绘图',
      address: `werden:figure/${figObj.id}`,
    })
  })

  it('does not roll up child artifacts for an unowned relay report', async () => {
    ws.upsertTopic({ id: 't-med', title: '医学测试', slug: 'med-test', phase: 'experimenting', updatedAt: 1 })
    const figObj = await ws.createObject('figure', 't-med', { title: '图 3：HR 森林图 + RD' })
    const relayText = JSON.stringify({ status: 'completed', agentName: '科研绘图', summary: '已生成图 3。', artifacts: [`werden:figure/${figObj.id}`] })
    const projectorWs = {
      dataRoot: ws.dataRoot,
      snapshot: (tid?: string) => ws.snapshot(tid),
      topicObjectSnapshot: (tid?: string) => ws.topicObjectSnapshot(tid),
      getBinding: () => undefined,
      objectDetailPlacement: (id: string, tid: string) => ws.objectDetailPlacement(id, tid),
      getOperation: (id: string) => id === 'op-relay-1'
        ? { id, kind: 'relay', payload: { sessionId: 's-sup', source: 's-fig', text: relayText } }
        : undefined,
    }
    const projected = projectTurns([
      { event: { seq: 1, type: 'user/message', data: { content: [{ type: 'text', text: '汇总' }] } } },
      { event: { seq: 2, type: 'user/message', data: { id: 'werden:op-relay-1', source: { kind: 'werden', form: 'relay' }, content: [{ type: 'text', text: relayText }] } } },
      { event: { seq: 3, type: 'assistant/message', data: { content: [{ type: 'text', text: '完成' }] } } },
      { event: { seq: 4, type: 'turn/end', data: {} } },
    ], 't-med', { sessionId: 's-sup', workspace: projectorWs as never })
    const finalAssistant = [...projected].reverse().find(m => m.role === 'assistant')
    expect(finalAssistant?.deliverables ?? []).toEqual([])
  })
})
