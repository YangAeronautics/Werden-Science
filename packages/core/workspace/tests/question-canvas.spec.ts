import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deriveEdgeValidity, deriveObjectValidity } from '@werden-science/dsh-contracts'
import * as workspacePlugin from '../src/index.ts'

const roots: string[] = []
const disposers: (() => Promise<void> | void)[] = []

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'werden-qcanvas-ws-'))
  roots.push(dir)
  return dir
}

async function open(dataRoot: string) {
  const ctx = new Context()
  const fiber = ctx.plugin(workspacePlugin, { dataRoot })
  disposers.push(() => fiber.dispose())
  await fiber.await()
  return { ctx, fiber, ws: ctx.werdenWorkspace }
}

afterEach(async () => {
  while (disposers.length > 0) {
    await disposers.pop()!()
  }
  while (roots.length > 0) {
    rmSync(roots.pop()!, { recursive: true, force: true })
  }
})

describe('SqlQuestionCanvasStore', () => {
  it('persists Question DAG, enforces v>=2 trigger provenance, and preserves historical links without silent rewrite', async () => {
    const dataRoot = tempRoot()
    const { fiber: fiber1, ws } = await open(dataRoot)

    ws.upsertTopic({ id: 't-llm', slug: 'kv-cache', title: '长上下文 KV 压缩', phase: 'experimenting', updatedAt: 1 })
    ws.questionCanvas.setTopicRules('t-llm', [
      { id: 'r1', text: '所有结论必须附带 128k 上下文显存与检索召回双指标', category: 'constraint' },
    ])

    const q0 = ws.questionCanvas.upsertQuestion({
      id: 'q0',
      topicId: 't-llm',
      code: 'Q0',
      title: '如何在消费级单卡实现百万上下文无损推理？',
      focusTier: 'horizon',
      what: '大视野北极星问题',
      why: '领域长期瓶颈',
      how: '持续追踪压缩与硬件协同',
      progress: '长期视野',
    })
    const q1 = ws.questionCanvas.upsertQuestion({
      id: 'q1',
      topicId: 't-llm',
      code: 'Q1',
      title: '滑窗稀疏注意力能否压缩 60% KV 显存？',
      focusTier: 'active',
      what: '验证局部滑窗压缩',
      why: '降低单卡显存峰值',
      how: '4k 窗口对比全注意力',
      progress: '正在跑 v1 消融',
    })
    const qPre = ws.questionCanvas.upsertQuestion({
      id: 'q-pre',
      topicId: 't-llm',
      code: 'Q_pre',
      title: '长程检索基准数据集是否存在位置偏置？',
      focusTier: 'active',
      what: '排除评测基准偏差',
      why: '否则无法判定压缩是否真的伤及长程召回',
      how: '针刺位置均匀采样校验',
      progress: '待核验',
    })

    // Self-loop must be rejected
    expect(() =>
      ws.questionCanvas.upsertQuestionEdge({
        topicId: 't-llm',
        fromQuestionId: q1.id,
        toQuestionId: q1.id,
        relation: 'blocks',
      }),
    ).toThrow(/自连/)

    // Valid relation edges: generalizes + blocks
    ws.questionCanvas.upsertQuestionEdge({
      id: 'e-up',
      topicId: 't-llm',
      fromQuestionId: q1.id,
      toQuestionId: q0.id,
      relation: 'generalizes',
      label: '显存墙子方向',
    })
    ws.questionCanvas.upsertQuestionEdge({
      id: 'e-blk',
      topicId: 't-llm',
      fromQuestionId: qPre.id,
      toQuestionId: q1.id,
      relation: 'blocks',
      label: '基准未校准前结论不可信',
    })

    // A canvas node is a real Object; the canvas only links to it.
    const exp1 = await ws.createObject('experiment', 't-llm', { title: 'v1 4k 滑窗消融实验' })
    const link1 = ws.questionCanvas.linkObjectToQuestion({
      id: 'l-exp1',
      topicId: 't-llm',
      objectId: exp1.id,
      questionId: q1.id,
      questionVersion: 1,
      relation: 'validates',
      stance: 'challenges',
    })
    expect(link1.questionVersion).toBe(1)

    // An Object from another topic cannot be linked here
    ws.upsertTopic({ id: 't-other', slug: 'other', title: '别的课题', phase: 'ideating', updatedAt: 1 })
    const foreign = await ws.createObject('experiment', 't-other', { title: '别课题的实验' })
    expect(() =>
      ws.questionCanvas.linkObjectToQuestion({
        topicId: 't-llm',
        objectId: foreign.id,
        questionId: q1.id,
        relation: 'validates',
      }),
    ).toThrow(/未挂载在当前课题/)

    // Revising without triggeredBy must fail
    expect(() =>
      ws.questionCanvas.reviseQuestionVersion({
        questionId: q1.id,
        what: 'v2 引入 Sink Token',
        why: '修复召回下降',
        how: '保留前 128 token',
        progress: '待测',
        triggeredBy: [],
      }),
    ).toThrow(/triggeredBy/)

    // Revising with trigger advances to v2 while leaving link1 bound to v1
    const q1v2 = ws.questionCanvas.reviseQuestionVersion({
      questionId: q1.id,
      what: 'Sink Token + 页式低秩 KV 联合压缩',
      why: 'v1 消融显示纯局部滑窗丢失首段锚点注意力',
      how: '保留前 128 Sink + 中段 4-bit 低秩',
      progress: 'v2 方案已确立',
      triggeredBy: [{ objectId: exp1.id, objectTitle: 'v1 4k 滑窗消融实验', objectKind: 'experiment' }],
    })
    expect(q1v2.currentVersion).toBe(2)
    expect(q1v2.versions).toHaveLength(2)
    expect(q1v2.versions[0]!.status).toBe('superseded')
    expect(q1v2.versions[1]!.status).toBe('active')

    // Re-open database in a fresh Context to confirm durability
    await fiber1.dispose()
    disposers.pop()

    const reopened = await open(dataRoot)
    const snap = await reopened.ws.questionCanvasSnapshot('t-llm')
    expect(snap.rules).toHaveLength(1)
    expect(snap.questions).toHaveLength(3)
    expect(snap.questionEdges).toHaveLength(2)
    expect(snap.objects).toHaveLength(1)
    expect(snap.objectLinks).toHaveLength(1)
    expect(snap.objects[0]).toMatchObject({ objectId: exp1.id, kind: 'experiment', title: 'v1 4k 滑窗消融实验', state: 'active' })

    // Historical v1 link stays at v1 -> automatically derived as needs_retest!
    const reopenedQ1 = snap.questions.find(q => q.id === 'q1')!
    const reopenedObj = snap.objects[0]!
    const reopenedLink = snap.objectLinks[0]!
    expect(reopenedLink.questionVersion).toBe(1)
    expect(deriveEdgeValidity(reopenedLink, reopenedQ1, reopenedObj)).toBe('needs_retest')
    expect(deriveObjectValidity(reopenedObj, snap.objectLinks, new Map([[reopenedQ1.id, reopenedQ1]]))).toBe(
      'needs_retest',
    )
  })

  it('supports Ghost Proposal accept as active or spark, reject, and focus tier transitions', async () => {
    const dataRoot = tempRoot()
    const { ws } = await open(dataRoot)

    ws.questionCanvas.upsertQuestion({
      id: 'q-main',
      topicId: 't-bio',
      code: 'Q1',
      title: '配体结合口袋动态构象采样',
      focusTier: 'active',
      what: '主线问题',
      why: '关键机制',
      how: '增强采样 MD',
      progress: '进行中',
    })

    const pSpark = ws.questionCanvas.createProposal({
      topicId: 't-bio',
      level: 'L4',
      kind: 'create_question',
      summary: '顺带探索别构位点耦合效应',
      rationale: 'MD 轨迹中出现远端残基协同位移',
      payload: {
        id: 'q-spark-1',
        code: 'Q_s1',
        title: '远端别构位点是否反调控主口袋开启？',
        focusTier: 'active',
        fromQuestionId: 'q-main',
        relation: 'sparks',
        edgeLabel: '轨迹衍生线索',
        what: '验证远端别构通道',
      },
    })

    // User chooses to accept the proposal into the lightweight `spark` tier instead of polluting `active`
    const accepted = ws.questionCanvas.acceptProposal(pSpark.id, { focusTier: 'spark' })
    expect(accepted.proposal.status).toBe('accepted')
    expect(accepted.question?.focusTier).toBe('spark')
    expect(accepted.edge?.relation).toBe('sparks')

    // Promote spark -> active, then shelve with reason, then restore
    const promoted = ws.questionCanvas.setQuestionFocusTier('q-spark-1', 'active')
    expect(promoted.focusTier).toBe('active')
    const shelved = ws.questionCanvas.setQuestionFocusTier('q-spark-1', 'shelved', '消融显示效应弱于 2%')
    expect(shelved.focusTier).toBe('shelved')
    expect(shelved.shelvedReason).toBe('消融显示效应弱于 2%')

    // Reject another proposal
    const pReject = ws.questionCanvas.createProposal({
      topicId: 't-bio',
      level: 'L4',
      kind: 'shelve_question',
      targetQuestionId: 'q-main',
      summary: '建议搁置 Q1',
      rationale: '测试忽略路径',
      payload: { questionId: 'q-main' },
    })
    const rejected = ws.questionCanvas.rejectProposal(pReject.id)
    expect(rejected.status).toBe('rejected')
    expect(ws.questionCanvas.getQuestion('q-main')?.focusTier).toBe('active')
  })

  it('resolves question codes and proposalIds in acceptAllPendingProposals to build a connected multi-tier skeleton in one batch', async () => {
    const dataRoot = tempRoot()
    const { ws } = await open(dataRoot)

    ws.upsertTopic({ id: 't-code2vid', slug: 'code2vid', title: 'Code2Video 机理', phase: 'ideation', updatedAt: 1 })

    const pQ0 = ws.questionCanvas.createProposal({
      topicId: 't-code2vid',
      level: 'L4',
      kind: 'create_question',
      summary: '北极星 Q0：代码即渲染的能力上限',
      rationale: '顶层视野问题',
      payload: { code: 'Q0', title: '代码即渲染能否稳定表达视觉意图？', focusTier: 'horizon', what: '顶层视野' },
      createdAt: 100,
    })
    ws.questionCanvas.createProposal({
      topicId: 't-code2vid',
      level: 'L4',
      kind: 'create_question',
      summary: '主攻 Q1：归因拆解（连自 Q0）',
      rationale: '从 Q0 向下细分',
      payload: {
        code: 'Q1',
        title: '表现多少来自模型权重、多少来自脚手架？',
        focusTier: 'active',
        fromQuestionId: 'Q0',
        relation: 'decomposes',
        edgeLabel: '向下拆解核心归因',
        what: '拆解归因',
      },
      createdAt: 101,
    })
    ws.questionCanvas.createProposal({
      topicId: 't-code2vid',
      level: 'L4',
      kind: 'create_question',
      summary: '灵感 Q_spark：程序式音频同步（连自 Q1）',
      rationale: '探索延伸线索',
      payload: {
        code: 'Q_spark',
        title: '代码生成的画面能否同步生成节拍音频？',
        focusTier: 'spark',
        fromQuestionId: 'Q1',
        relation: 'sparks',
        edgeLabel: '衍生多模态灵感',
        what: '音频同步',
      },
      createdAt: 102,
    })
    ws.questionCanvas.createProposal({
      topicId: 't-code2vid',
      level: 'L4',
      kind: 'link_questions',
      summary: '显式反向拔高边 Q1 -> Q0',
      rationale: '通过 proposalId 引用 Q0',
      payload: {
        fromQuestionId: 'Q1',
        toQuestionId: pQ0.id,
        relation: 'generalizes',
        label: '向上抽象至代码渲染边界',
      },
      createdAt: 103,
    })

    const batch = ws.questionCanvas.acceptAllPendingProposals('t-code2vid')
    expect(batch.skipped).toHaveLength(0)
    expect(batch.accepted).toHaveLength(4)

    const snap = ws.questionCanvas.snapshot('t-code2vid')
    expect(snap.questions).toHaveLength(3)
    expect(snap.questions.find(q => q.code === 'Q0')?.focusTier).toBe('horizon')
    expect(snap.questions.find(q => q.code === 'Q1')?.focusTier).toBe('active')
    expect(snap.questions.find(q => q.code === 'Q_spark')?.focusTier).toBe('spark')
    expect(snap.questionEdges).toHaveLength(3)
    expect(snap.questionEdges.map(e => e.relation).sort()).toEqual(['decomposes', 'generalizes', 'sparks'])
  })

  it('never creates an Object from an attach proposal and creates one only after a confirmed create_object proposal', async () => {
    const dataRoot = tempRoot()
    const { ws } = await open(dataRoot)
    ws.upsertTopic({ id: 't-obj', slug: 'obj', title: '对象投影', phase: 'experimenting', updatedAt: 1 })
    ws.questionCanvas.upsertQuestion({
      id: 'q1', topicId: 't-obj', code: 'Q1', title: '主问题', what: 'w', why: '', how: '', progress: '',
    })

    // attach_object without an existing objectId is refused: the canvas cannot conjure objects
    const attach = ws.questionCanvas.createProposal({
      topicId: 't-obj',
      level: 'L3',
      kind: 'attach_object',
      targetQuestionId: 'q1',
      summary: '挂一个还不存在的实验',
      rationale: '测试',
      payload: { kind: 'experiment', title: '凭空实验' },
    })
    expect(() => ws.questionCanvas.acceptProposal(attach.id)).toThrow(/objectId/)
    expect(ws.topicObjectSnapshot('t-obj').objects).toHaveLength(0)

    // An unknown objectId is refused too
    const unknown = ws.questionCanvas.createProposal({
      topicId: 't-obj',
      level: 'L3',
      kind: 'attach_object',
      targetQuestionId: 'q1',
      summary: '挂一个不存在的对象',
      rationale: '测试',
      payload: { objectId: '00000000-0000-4000-8000-000000000000' },
    })
    expect(() => ws.questionCanvas.acceptProposal(unknown.id)).toThrow(/未挂载在当前课题/)

    // create_object only stages; the canvas-only store refuses it and leaves it pending
    const create = ws.questionCanvas.createProposal({
      topicId: 't-obj',
      level: 'L4',
      kind: 'create_object',
      summary: '新建实验「TRPL 寿命对比」',
      rationale: '负结果需要独立留档',
      targetQuestionId: 'q1',
      payload: { kind: 'experiment', title: 'TRPL 寿命对比', relation: 'validates' },
    })
    expect(() => ws.questionCanvas.acceptProposal(create.id)).toThrow(/create_object/)
    expect(ws.questionCanvas.getProposal(create.id)?.status).toBe('pending')
    expect(ws.topicObjectSnapshot('t-obj').objects).toHaveLength(0)

    // The workspace creates the Object once the researcher confirms
    const accepted = await ws.acceptCanvasProposal(create.id)
    expect(accepted.objectId).toBeTruthy()
    expect(accepted.proposal.status).toBe('accepted')
    expect(accepted.proposal.payload._acceptedObjectId).toBe(accepted.objectId)
    expect(accepted.link?.questionId).toBe('q1')
    const snap = await ws.questionCanvasSnapshot('t-obj')
    expect(snap.objects).toHaveLength(1)
    expect(snap.objects[0]).toMatchObject({ objectId: accepted.objectId, kind: 'experiment', title: 'TRPL 寿命对比' })
    expect(snap.objectLinks).toHaveLength(1)
    expect(ws.questionCanvas.legacyObjects()).toHaveLength(0)

    // Accepting twice is refused
    await expect(ws.acceptCanvasProposal(create.id)).rejects.toThrow(/已处理/)
    expect(await ws.objects.list('t-obj')).toHaveLength(1)
    expect(ws.questionCanvas.snapshot('t-obj').objectLinks).toHaveLength(1)
  })

  it('accepts create_object once under concurrent clicks; a rejected proposal cannot leave an orphan', async () => {
    const { ws } = await open(tempRoot())
    const topicId = 'atomic'
    ws.upsertTopic({ id: topicId, slug: topicId, title: 'test', phase: 'ideating', updatedAt: 1 })
    const input = { topicId, level: 'L4', kind: 'create_object',
      summary: 'split suggestion', rationale: 'test', payload: { kind: 'idea', title: 'candidate' } } as const
    const propose = () => ws.questionCanvas.createProposal(input)
    const rejected = propose()
    ws.questionCanvas.rejectProposal(rejected.id)
    await expect(ws.acceptCanvasProposal(rejected.id)).rejects.toMatchObject({ code: 'PROPOSAL_ALREADY_DECIDED' })
    expect(await ws.objects.list(topicId)).toHaveLength(0)
    expect(ws.questionCanvas.createProposal({ ...input, id: rejected.id }).status).toBe('rejected')
    expect(() => ws.questionCanvas.createProposal({ ...input, id: rejected.id, topicId: 'foreign' })).toThrow('已用于其他内容')
    expect(() => ws.questionCanvas.createProposal({ ...input, id: rejected.id, summary: 'different' })).toThrow('已用于其他内容')
    expect(() => ws.questionCanvas.createProposal({ ...input, id: rejected.id, kind: 'attach_object' })).toThrow('已用于其他内容')
    const pending = propose()
    const results = await Promise.allSettled([ws.acceptCanvasProposal(pending.id), ws.acceptCanvasProposal(pending.id)])
    expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(row => row.status === 'rejected')).toHaveLength(1)
    const id = ws.questionCanvas.getProposal(pending.id)?.payload._acceptedObjectId
    expect((await ws.objects.list(topicId)).map(row => row.id)).toEqual([id])
  })

  it('rolls back a failed link, then materializes the one accepted reservation after a simulated interruption', async () => {
    const root = tempRoot(), { ws, fiber } = await open(root)
    const topicId = 'restart'
    ws.upsertTopic({ id: topicId, slug: topicId, title: 'test', phase: 'ideating', updatedAt: 1 })
    ws.questionCanvas.upsertQuestion({ id: 'q', topicId, code: 'Q', title: 'question', what: 'test', why: '', how: '', progress: '' })
    const proposal = ws.questionCanvas.createProposal({ topicId, level: 'L4', kind: 'create_object', targetQuestionId: 'q',
      summary: 'new idea', rationale: 'test', payload: { kind: 'idea', title: 'candidate' } })
    const link = vi.spyOn(ws.questionCanvas, 'linkObjectToQuestion').mockImplementationOnce(() => { throw Error('link failed') })
    await expect(ws.acceptCanvasProposal(proposal.id)).rejects.toThrow('link failed')
    link.mockRestore()
    expect(ws.questionCanvas.getProposal(proposal.id)?.status).toBe('pending')
    expect(ws.objectPlacements(topicId)).toHaveLength(0)
    const stop = vi.spyOn(ws.objects, 'ensureReserved').mockImplementationOnce(() => { throw Error('disk unavailable') })
    await expect(ws.acceptCanvasProposal(proposal.id)).rejects.toMatchObject({ code: 'OBJECT_RECOVERY_REQUIRED' })
    stop.mockRestore()
    const id = ws.questionCanvas.getProposal(proposal.id)?.payload._acceptedObjectId
    expect(id).toBeTruthy()
    expect(() => ws.questionCanvas.linkObjectToQuestion({ topicId, objectId: String(id), questionId: 'q', relation: 'validates' })).toThrow(/未挂载/)
    await expect(ws.acceptCanvasProposal(proposal.id)).rejects.toMatchObject({ code: 'PROPOSAL_ALREADY_DECIDED' })
    await fiber.dispose()
    const { ws: reopened } = await open(root)
    expect((await reopened.objects.list(topicId)).map(item => item.id)).toEqual([id])
    expect((await reopened.questionCanvasSnapshot(topicId)).objectLinks).toMatchObject([{ objectId: id, questionId: 'q' }])
    expect(reopened.questionCanvas.createProposal(proposal).status).toBe('accepted')
    await expect(reopened.acceptCanvasProposal(proposal.id)).rejects.toMatchObject({ code: 'PROPOSAL_ALREADY_DECIDED' })
    expect(await reopened.objects.list(topicId)).toHaveLength(1)
  })

  it('keeps directed question relations acyclic and lets symmetric relations close a pair', async () => {
    const { ws } = await open(tempRoot())
    ws.upsertTopic({ id: 't-dag', slug: 'dag', title: '无环', phase: 'experimenting', updatedAt: 1 })
    const q = (id: string, code: string) =>
      ws.questionCanvas.upsertQuestion({ id, topicId: 't-dag', code, title: code, what: 'w', why: '', how: '', progress: '' })
    q('qa', 'Q1')
    q('qb', 'Q2')
    q('qc', 'Q3')
    const edge = (from: string, to: string, relation: 'decomposes' | 'generalizes' | 'blocks' | 'sparks' | 'competes' | 'trades_off') =>
      ws.questionCanvas.upsertQuestionEdge({ topicId: 't-dag', fromQuestionId: from, toQuestionId: to, relation })

    edge('qa', 'qb', 'decomposes')
    edge('qb', 'qc', 'decomposes')
    // closing the chain is refused, with a stable code
    expect(() => edge('qc', 'qa', 'decomposes')).toThrow(/环路/)
    try { edge('qc', 'qa', 'decomposes') } catch (error) { expect((error as { code?: string }).code).toBe('QUESTION_EDGE_CYCLE') }

    // a loop through another directed relation is refused too
    edge('qb', 'qa', 'generalizes')
    expect(() => edge('qa', 'qb', 'blocks')).toThrow(/环路/)
    expect(() => edge('qa', 'qb', 'sparks')).toThrow(/环路/)
    // "A under B" and "B under A" at once is a loop, in either wording
    expect(() => edge('qa', 'qb', 'generalizes')).toThrow(/环路/)
    expect(() => edge('qb', 'qa', 'decomposes')).toThrow(/环路/)

    // symmetric relations never count: both directions of a tension may exist
    edge('qa', 'qc', 'competes')
    edge('qc', 'qa', 'competes')
    edge('qa', 'qc', 'trades_off')
    edge('qc', 'qa', 'trades_off')

    // re-saving an existing directed edge with the same id is not a new loop
    ws.questionCanvas.upsertQuestionEdge({ id: 'e-keep', topicId: 't-dag', fromQuestionId: 'qa', toQuestionId: 'qb', relation: 'decomposes' })
    expect(() =>
      ws.questionCanvas.upsertQuestionEdge({ id: 'e-keep', topicId: 't-dag', fromQuestionId: 'qa', toQuestionId: 'qb', relation: 'decomposes' }),
    ).not.toThrow()
    expect(ws.questionCanvas.snapshot('t-dag').questionEdges.filter(e => e.relation === 'decomposes')).toHaveLength(3)
  })

  it('skips a batch proposal that would close a loop and accepts the rest', async () => {
    const { ws } = await open(tempRoot())
    ws.upsertTopic({ id: 't-loop', slug: 'loop', title: '批量', phase: 'experimenting', updatedAt: 1 })
    ws.questionCanvas.upsertQuestion({ id: 'q1', topicId: 't-loop', code: 'Q1', title: 'Q1', what: 'w', why: '', how: '', progress: '' })
    ws.questionCanvas.upsertQuestion({ id: 'q2', topicId: 't-loop', code: 'Q2', title: 'Q2', what: 'w', why: '', how: '', progress: '' })
    ws.questionCanvas.upsertQuestionEdge({ topicId: 't-loop', fromQuestionId: 'q1', toQuestionId: 'q2', relation: 'decomposes' })
    ws.questionCanvas.createProposal({
      topicId: 't-loop', level: 'L4', kind: 'link_questions', summary: '反向细分', rationale: '会成环',
      payload: { fromQuestionId: 'q2', toQuestionId: 'q1', relation: 'decomposes' }, createdAt: 1,
    })
    ws.questionCanvas.createProposal({
      topicId: 't-loop', level: 'L4', kind: 'link_questions', summary: 'Q2 阻塞 Q1', rationale: '正常',
      payload: { fromQuestionId: 'q2', toQuestionId: 'q1', relation: 'blocks' }, createdAt: 2,
    })
    const batch = ws.questionCanvas.acceptAllPendingProposals('t-loop')
    expect(batch.accepted).toHaveLength(1)
    expect(batch.skipped).toHaveLength(1)
    expect(batch.skipped[0]!.reason).toMatch(/环路/)
  })

  it('adopts pre-projection canvas nodes into real Objects when the workspace opens', async () => {
    const dataRoot = tempRoot()
    const first = await open(dataRoot)
    first.ws.upsertTopic({ id: 't-legacy', slug: 'legacy', title: '旧画布', phase: 'experimenting', updatedAt: 1 })
    first.ws.questionCanvas.upsertQuestion({
      id: 'q1', topicId: 't-legacy', code: 'Q1', title: '旧问题', what: 'w', why: '', how: '', progress: '',
    })
    await first.fiber.dispose()
    disposers.pop()

    // Seed the pre-projection table and a link that still points at a canvas-only node.
    const db = new DatabaseSync(join(dataRoot, '.werden', 'werden.db'))
    try {
      db.exec(`CREATE TABLE canvas_objects (
        id TEXT PRIMARY KEY, topic_id TEXT NOT NULL, kind TEXT NOT NULL, updated_at INTEGER NOT NULL, doc TEXT NOT NULL
      )`)
      db.prepare('INSERT INTO canvas_objects VALUES (?,?,?,?,?)').run(
        'obj-exp-legacy', 't-legacy', 'experiment', 5,
        JSON.stringify({ id: 'obj-exp-legacy', topicId: 't-legacy', kind: 'experiment', title: '旧画布实验', metricLine: 'KV -62%' }),
      )
      db.prepare('INSERT INTO object_question_links VALUES (?,?,?,?,?,?,?,?)').run(
        'l-legacy', 't-legacy', 'obj-exp-legacy', 'q1', 1, 'validates', 5,
        JSON.stringify({ id: 'l-legacy', topicId: 't-legacy', objectId: 'obj-exp-legacy', questionId: 'q1', questionVersion: 1, relation: 'validates', createdAt: 5 }),
      )
      db.prepare('UPDATE question_nodes SET doc = ? WHERE id = ?').run(
        JSON.stringify({
          id: 'q1', topicId: 't-legacy', code: 'Q1', title: '旧问题', focusTier: 'active', currentVersion: 1,
          versions: [{ version: 1, status: 'active', what: 'w', why: '', how: '', progress: '', triggeredBy: [{ objectId: 'obj-exp-legacy', objectTitle: '旧画布实验', objectKind: 'experiment' }], createdAt: 1 }],
          updatedAt: 1,
        }),
        'q1',
      )
    } finally {
      db.close()
    }

    const reopened = await open(dataRoot)
    expect(await reopened.ws.migrateCanvasObjects()).toBe(1)
    expect(reopened.ws.questionCanvas.legacyObjects()).toHaveLength(0)
    const snap = await reopened.ws.questionCanvasSnapshot('t-legacy')
    expect(snap.objects).toHaveLength(1)
    const adopted = snap.objects[0]!
    expect(adopted.objectId).not.toBe('obj-exp-legacy')
    expect(adopted).toMatchObject({ kind: 'experiment', title: '旧画布实验', metricLine: 'KV -62%' })
    expect(snap.objectLinks).toHaveLength(1)
    expect(snap.objectLinks[0]!.objectId).toBe(adopted.objectId)
    expect(snap.questions[0]!.versions[0]!.triggeredBy[0]!.objectId).toBe(adopted.objectId)
  })
})
