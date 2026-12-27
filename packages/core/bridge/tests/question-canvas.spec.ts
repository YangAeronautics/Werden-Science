import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { describe, expect, it, vi } from 'vitest'
import * as bridge from '../src/index.ts'

describe('bridge question-canvas routes and snapshot projection', () => {
  it('enforces owner auth, projects questionCanvas in snapshot, and handles proposals, focus tiers, edges, and links', async () => {
    const root = mkdtempSync(join(tmpdir(), 'werden-bridge-qcanvas-'))
    const ctx = new Context()
    let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
    const server = createServer((req, res) => (handler ? void handler(req, res) : res.writeHead(404).end()))
    await listenFetchSafeServer(server)
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/`

    let wsFiber: { dispose(): Promise<void> | void } | undefined
    let bridgeFiber: { dispose(): Promise<void> | void } | undefined

    try {
      wsFiber = ctx.plugin(workspace, { dataRoot: root })
      await wsFiber.await()
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't1', slug: 'aero-heat', title: '乘波体气动热', phase: 'experimenting', updatedAt: 1 })
      ws.questionCanvas.upsertQuestion({
        id: 'q1',
        topicId: 't1',
        code: 'Q1',
        title: '前缘钝化半径增大后升阻比损失机理是什么？',
        focusTier: 'active',
        what: '量化钝化半径 R 对 L/D 的非线性影响',
        why: '工程热防护要求最小钝化半径',
        how: 'Ma=6 黏性 CFD 参数扫描',
        progress: 'v1 基准已完成',
      })

      ctx.provide('webServer' as never, {
        register: (r: { path: string; handler: typeof handler }) => {
          handler = r.handler
          return () => {
            handler = undefined
          }
        },
      } as never)
      ctx.provide('connection' as never, {
        fetch: { register: () => async () => {} },
        admit: (req: IncomingMessage) =>
          req.headers.cookie === 'owner'
            ? { peer: { principal: { kind: 'owner' }, signal: new AbortController().signal } }
            : { rejection: 401 },
      } as never)
      ctx.provide('werdenAgents' as never, { listDomains: () => [] } as never)
      const list = vi.fn(() => { throw new Error('Snapshot must not scan host history') })
      ctx.provide('sessionController' as never, {
        list,
        state: async () => ({ running: false }),
        prompt: async () => ({ opId: 'op' }),
        events: async () => ({ records: [], hasMore: false }),
      } as never)

      bridgeFiber = ctx.plugin(bridge)
      await bridgeFiber.await()

      // Non-owner blocked
      const unauth = await fetch(`${base}question-canvas`)
      expect(unauth.status).toBe(401)

      const get = (p: string) => fetch(base + p, { headers: { cookie: 'owner' } })
      const sendJson = (method: string, p: string, data: unknown) =>
        fetch(base + p, {
          method,
          headers: { cookie: 'owner', 'content-type': 'application/json' },
          body: JSON.stringify(data),
        })

      // Snapshot includes questionCanvas
      const cursor = ws.latestEventSeq()
      // Emulate a durable proposal arriving while constructing the response. A
      // newer cursor would hide this event from the next client long poll.
      const appendAfterProjection = vi.spyOn(ws, 'listCustomPresets').mockImplementationOnce(() => {
        ws.appendEvent('question-canvas-updated', { topicId: 't1', action: 'proposal-created' })
        return []
      })
      const snapRes = await get('snapshot')
      expect(list).not.toHaveBeenCalled()
      appendAfterProjection.mockRestore()
      expect(snapRes.status).toBe(200)
      const snapJson = (await snapRes.json()) as {
        cursor: number
        questionCanvas?: { questions: Array<{ id: string }> }
      }
      expect(snapJson.cursor).toBe(cursor)
      expect((await (await get(`events?after=${snapJson.cursor}`)).json()).events).toMatchObject([{ type: 'question-canvas-updated' }])
      expect(snapJson.questionCanvas?.questions.map(q => q.id)).toEqual(['q1'])

      // Create Ghost Proposal
      const createPropRes = await sendJson('POST', 'question-canvas/proposals', {
        topicId: 't1',
        level: 'L4',
        kind: 'create_question',
        summary: '新增前置阻塞问题：网格边界层 y+ 是否满足热流收敛？',
        rationale: '粗网格会系统性低估驻点热流 18%',
        payload: {
          id: 'q-pre',
          code: 'Q_pre',
          title: '驻点区 y+<1 网格无关性是否满足？',
          focusTier: 'active',
          what: '验证热流网格无关性',
        },
      })
      expect(createPropRes.status).toBe(200)
      const created = (await createPropRes.json()) as { proposal: { id: string; status: string } }
      expect(created.proposal.status).toBe('pending')

      // Accept proposal into spark tier first, then promote via PATCH /focus
      const acceptRes = await sendJson('POST', `question-canvas/proposals/${created.proposal.id}/accept`, {
        focusTier: 'spark',
      })
      expect(acceptRes.status).toBe(200)
      const accepted = (await acceptRes.json()) as { question: { id: string; focusTier: string } }
      expect(accepted.question.id).toBe('q-pre')
      expect(accepted.question.focusTier).toBe('spark')

      const focusRes = await sendJson('PATCH', 'question-canvas/questions/q-pre/focus', {
        focusTier: 'active',
      })
      expect(focusRes.status).toBe(200)
      const focused = (await focusRes.json()) as { question: { focusTier: string } }
      expect(focused.question.focusTier).toBe('active')

      // Create a blocks edge between q-pre -> q1
      const edgeRes = await sendJson('POST', 'question-canvas/edges', {
        topicId: 't1',
        fromQuestionId: 'q-pre',
        toQuestionId: 'q1',
        relation: 'blocks',
        label: '热流收敛门槛',
      })
      expect(edgeRes.status).toBe(200)
      const edgeData = (await edgeRes.json()) as { edge: { relation: string } }
      expect(edgeData.edge.relation).toBe('blocks')

      // A link needs an Object that already exists; the canvas never creates one here.
      const missingObject = await sendJson('POST', 'question-canvas/links', {
        topicId: 't1',
        questionId: 'q1',
        relation: 'validates',
      })
      expect(missingObject.status).toBe(400)

      const experiment = await ws.createObject('experiment', 't1', { title: 'Ma=6 钝化半径参数扫描' })
      const linkRes = await sendJson('POST', 'question-canvas/links', {
        topicId: 't1',
        questionId: 'q1',
        objectId: experiment.id,
        relation: 'validates',
      })
      expect(linkRes.status).toBe(200)
      const linkData = (await linkRes.json()) as { snapshot: { objects: Array<{ objectId: string }>; objectLinks: unknown[] } }
      expect(linkData.snapshot.objects.map(o => o.objectId)).toEqual([experiment.id])
      expect(linkData.snapshot.objectLinks).toHaveLength(1)

      // A create_object proposal only lands after the researcher accepts it
      const objectPropRes = await sendJson('POST', 'question-canvas/proposals', {
        topicId: 't1',
        level: 'L4',
        kind: 'create_object',
        summary: '新建实验「y+ 网格无关性扫描」',
        rationale: '热流结论需要独立留档',
        targetQuestionId: 'q1',
        payload: { kind: 'experiment', title: 'y+ 网格无关性扫描', relation: 'validates' },
      })
      expect(objectPropRes.status).toBe(200)
      const objectProp = (await objectPropRes.json()) as { proposal: { id: string; status: string } }
      expect(objectProp.proposal.status).toBe('pending')
      const objectAccept = await sendJson('POST', `question-canvas/proposals/${objectProp.proposal.id}/accept`, {})
      expect(objectAccept.status).toBe(200)
      const objectCreated = (await objectAccept.json()) as { objectId: string; snapshot: { objects: Array<{ title: string }> } }
      expect(objectCreated.objectId).toBeTruthy()
      expect(objectCreated.snapshot.objects.map(o => o.title).sort()).toEqual(['Ma=6 钝化半径参数扫描', 'y+ 网格无关性扫描'])

      // Reject a second proposal
      const p2Res = await sendJson('POST', 'question-canvas/proposals', {
        topicId: 't1',
        level: 'L4',
        kind: 'shelve_question',
        targetQuestionId: 'q1',
        summary: '临时测试搁置',
        rationale: '用于验证忽略流程',
        payload: { questionId: 'q1' },
      })
      const p2 = (await p2Res.json()) as { proposal: { id: string } }
      const rejRes = await sendJson('POST', `question-canvas/proposals/${p2.proposal.id}/reject`, {})
      expect(rejRes.status).toBe(200)
      const rejData = (await rejRes.json()) as { proposal: { status: string } }
      expect(rejData.proposal.status).toBe('rejected')

      // Batch accept-all skeleton proposals by question code
      await sendJson('POST', 'question-canvas/proposals', {
        topicId: 't1',
        level: 'L4',
        kind: 'create_question',
        summary: '北极星总问题 Q0',
        rationale: '顶层视野',
        payload: { code: 'Q0', title: '高超声速气动热-升阻比全局极限', focusTier: 'horizon' },
      })
      await sendJson('POST', 'question-canvas/proposals', {
        topicId: 't1',
        level: 'L4',
        kind: 'link_questions',
        summary: 'Q0 向下拆解至 Q1',
        rationale: '用编号直接连边',
        payload: { fromQuestionId: 'Q0', toQuestionId: 'Q1', relation: 'decomposes', label: '拆解前缘瓶颈' },
      })
      const batchRes = await sendJson('POST', 'question-canvas/proposals/accept-all', { topicId: 't1' })
      expect(batchRes.status).toBe(200)
      const batchData = (await batchRes.json()) as {
        accepted: unknown[]
        skipped: unknown[]
        snapshot: { questions: Array<{ code: string; focusTier: string }>; questionEdges: Array<{ relation: string }> }
      }
      expect(batchData.skipped).toHaveLength(0)
      expect(batchData.accepted).toHaveLength(2)
      expect(batchData.snapshot.questions.find(q => q.code === 'Q0')?.focusTier).toBe('horizon')
      expect(batchData.snapshot.questionEdges.some(e => e.relation === 'decomposes')).toBe(true)
    } finally {
      await bridgeFiber?.dispose()
      await wsFiber?.dispose()
      await new Promise<void>(r => server.close(() => r()))
      rmSync(root, { recursive: true, force: true })
    }
  })
})
