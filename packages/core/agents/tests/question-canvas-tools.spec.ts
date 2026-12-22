import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import * as workspacePlugin from '@werden-science/dsh-workspace'
import type { SessionBinding } from '@werden-science/dsh-contracts'
import { sessionTools } from '../src/tools.ts'
import type { Orchestrator } from '../src/orchestrator.ts'

const roots: string[] = []
const disposers: (() => Promise<void> | void)[] = []

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'werden-qcanvas-agents-'))
  roots.push(dir)
  return dir
}

afterEach(async () => {
  while (disposers.length > 0) {
    await disposers.pop()!()
  }
  while (roots.length > 0) {
    rmSync(roots.pop()!, { recursive: true, force: true })
  }
})

describe('Supervisor question-canvas tools', () => {
  it('exposes werden_question_graph & werden_question_propose only to supervisor sessions and stages pending proposals', async () => {
    const ctx = new Context()
    const fiber = ctx.plugin(workspacePlugin, { dataRoot: tempRoot() })
    disposers.push(() => fiber.dispose())
    await fiber.await()
    const ws = ctx.werdenWorkspace
    const fakeService = { ws } as unknown as Orchestrator
    ws.upsertTopic({ id: 't-1', slug: 't-1', title: '气动热', phase: 'experimenting', updatedAt: 1 })

    const supervisorBinding: SessionBinding = {
      sessionId: 's-sup',
      topicId: 't-1',
      presetId: 'werden-supervisor',
      title: '总控',
    }
    const specialistBinding: SessionBinding = {
      sessionId: 's-lit',
      topicId: 't-1',
      presetId: 'werden-literature',
      parentSessionId: 's-sup',
      title: '文献分身',
    }

    const supTools = sessionTools(fakeService, supervisorBinding)
    const specTools = sessionTools(fakeService, specialistBinding)

    expect(supTools.some(t => t.name === 'werden_question_graph')).toBe(true)
    expect(supTools.some(t => t.name === 'werden_question_propose')).toBe(true)
    expect(specTools.some(t => t.name === 'werden_question_graph')).toBe(false)
    expect(specTools.some(t => t.name === 'werden_question_propose')).toBe(false)

    const proposeTool = supTools.find(t => t.name === 'werden_question_propose')!
    const graphTool = supTools.find(t => t.name === 'werden_question_graph')!
    const execCtx = { signal: new AbortController().signal } as never

    // Missing trigger for revise_question must throw ToolArgsError
    await expect(
      proposeTool.execute(
        {
          kind: 'revise_question',
          targetQuestionId: 'q1',
          summary: '推进到 v2',
          rationale: '测试缺少触发源',
        } as never,
        execCtx,
      ),
    ).rejects.toThrow(/triggerObjectId/)

    // Valid create_question Ghost Proposal lands in ws.questionCanvas as pending
    const staged = (await proposeTool.execute(
      {
        kind: 'create_question',
        code: 'Q2',
        title: '热流密度与升阻比的帕累托边界在哪里？',
        focusTier: 'active',
        summary: '拆解气动-热防护耦合子问题 Q2',
        rationale: '文献调研表明前缘钝化同时影响阻力与驻点热流',
        what: '量化前缘半径 R 变化下的 L/D 与热流权衡曲线',
      } as never,
      execCtx,
    )) as { proposalId: string; status: string }

    expect(staged.status).toBe('pending')
    expect(staged.proposalId).toBeTruthy()

    const readBack = (await graphTool.execute({} as never, execCtx)) as {
      proposals: Array<{ id: string; status: string }>
    }
    expect(readBack.proposals).toHaveLength(1)
    expect(readBack.proposals[0]!.id).toBe(staged.proposalId)
    expect(readBack.proposals[0]!.status).toBe('pending')

    // Propose a connected parent/child link by question code and accept all in one batch
    await proposeTool.execute(
      {
        kind: 'create_question',
        code: 'Q0',
        title: '高超声速气动热顶层边界',
        focusTier: 'horizon',
        summary: '新建北极星问题 Q0',
        rationale: '顶层视野问题',
      } as never,
      execCtx,
    )
    await proposeTool.execute(
      {
        kind: 'link_questions',
        fromQuestionId: 'Q0',
        toQuestionId: 'Q2',
        questionRelation: 'decomposes',
        edgeLabel: '拆解核心热流权衡',
        summary: '连线 Q0 -> Q2',
        rationale: '通过编号直接建立骨架连线',
      } as never,
      execCtx,
    )
    const batch = ws.questionCanvas.acceptAllPendingProposals('t-1')
    expect(batch.skipped).toHaveLength(0)
    const snap = ws.questionCanvas.snapshot('t-1')
    expect(snap.questions.find(q => q.code === 'Q0')?.focusTier).toBe('horizon')
    expect(snap.questionEdges).toHaveLength(1)
    expect(snap.questionEdges[0]?.relation).toBe('decomposes')
  })

  it('refuses to attach an Object that does not exist and stages create_object until the researcher confirms', async () => {
    const ctx = new Context()
    const fiber = ctx.plugin(workspacePlugin, { dataRoot: tempRoot() })
    disposers.push(() => fiber.dispose())
    await fiber.await()
    const ws = ctx.werdenWorkspace
    const fakeService = { ws } as unknown as Orchestrator
    ws.upsertTopic({ id: 't-1', slug: 't-1', title: '气动热', phase: 'experimenting', updatedAt: 1 })
    ws.questionCanvas.upsertQuestion({ id: 'q1', topicId: 't-1', code: 'Q1', title: '主问题', what: 'w', why: '', how: '', progress: '' })

    const proposeTool = sessionTools(fakeService, {
      sessionId: 's-sup',
      topicId: 't-1',
      presetId: 'werden-supervisor',
      title: '总控',
    }).find(t => t.name === 'werden_question_propose')!
    const execCtx = { signal: new AbortController().signal } as never

    await expect(
      proposeTool.execute(
        { kind: 'attach_object', targetQuestionId: 'q1', summary: '挂载', rationale: '缺少对象' } as never,
        execCtx,
      ),
    ).rejects.toThrow(/objectId/)

    const staged = (await proposeTool.execute(
      {
        kind: 'create_object',
        targetQuestionId: 'q1',
        objectKind: 'proof',
        objectTitle: '溢流判据推导',
        objectRelation: 'validates',
        summary: '新建推导「溢流判据推导」',
        rationale: '机理需要独立留档',
      } as never,
      execCtx,
    )) as { proposalId: string; status: string }
    expect(staged.status).toBe('pending')
    expect(ws.topicObjectSnapshot('t-1').objects).toHaveLength(0)

    const accepted = await ws.acceptCanvasProposal(staged.proposalId)
    expect(accepted.objectId).toBeTruthy()
    const snap = await ws.questionCanvasSnapshot('t-1')
    expect(snap.objects).toMatchObject([{ objectId: accepted.objectId, kind: 'proof', title: '溢流判据推导' }])
    expect(snap.objectLinks).toMatchObject([{ objectId: accepted.objectId, questionId: 'q1', relation: 'validates' }])
  })
})
