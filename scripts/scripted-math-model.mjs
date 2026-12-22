// Test-only model wire for @werden-science/dsh-math multi-agent interop on a real isolated DSH host.
// Drives supervisor -> werden-math -> (2 x werden-math-explorer + werden-math-referee) -> KaTeX PROOF-CARD.md
// with zero external inference and strict verification of role isolation and P7 non-formal disclosure.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { realpath } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

export const mathQuestion = '请用数学研究分身证明加权 Cauchy-Schwarz 不等式，并给出带核验状态的推理结论卡。'
const mathTask = '拆分两条互不重叠的探索路线，交独立审稿人复核，收敛胜出分支后输出带 KaTeX 公式与 P7 降级声明的 PROOF-CARD.md 并回报小准。'
const branchATask = '探索分支 A：尝试直接平方展开放缩估计并登记白板方向。'
const branchBTask = '探索分支 B：构造 Lagrange 平方和恒等式分解并发布证明草图，更新 STATE.md。'
const refereeTask = '独立审稿：读取白板方向，执行静态门控检查并对胜出方向提交 complete + finish=true 裁决。'
const summaryPrefix = '主管数学总结（合成脚本）'

const textBlock = value => ({ type: 'text', text: value })
const messageText = m => m.content.filter(b => b.type === 'text').map(b => b.text).join('\n')
const idFor = (role, name, suffix = '') => `math-${role}-${name}${suffix ? `-${suffix}` : ''}`

/**
 * Deterministic 4-role scripted reply function (`supervisor` | `math` | `math-explorer` | `math-referee`).
 * Pure protocol state machine with zero business execution so unit tests can verify every role offline.
 */
export function mathReply(role, { messages, tools = [] }) {
  const userTexts = messages.filter(m => m.role === 'user').map(messageText)
  const toolNames = new Set(tools.map(t => t.name))
  const call = (name, args, suffix = '') => {
    assert(toolNames.has(name), `Role ${role} did not receive expected tool ${name}`)
    return { type: 'tool-call', id: idFor(role, name, suffix), name, arguments: JSON.stringify(args) }
  }
  const result = (name, suffix = '') => {
    const targetId = idFor(role, name, suffix)
    const row = messages.findLast(m => m.role === 'tool' && m.toolCallId === targetId)
    if (!row) return undefined
    const body = messageText(row)
    assert(!row.isError, `${role}/${name}: ${body.slice(0, 300)}`)
    return JSON.parse(body)
  }

  if (role === 'supervisor') {
    assert(userTexts.some(m => m.includes(mathQuestion)), 'Supervisor did not see math question')
    assert(!toolNames.has('werden_math_referee_submit'), 'Supervisor must never receive math specialist tools')
    const dispatched = result('werden_dispatch_session')
    if (!dispatched) {
      return call('werden_dispatch_session', { presetId: 'werden-math', task: mathTask })
    }
    assert.equal(dispatched.status, 'dispatched')
    const relay = userTexts.findLast(m => m.includes('math-proof-card:'))
    if (!relay) return textBlock('已派发数学研究分身；等待多路探索与独立审稿回报。')
    const cardPath = relay.match(/topics\/[^\s"'`]+PROOF-CARD\.md/)?.[0]
    assert(cardPath && relay.includes('tier1_static_referee'), 'Incomplete math proof-card relay to supervisor')
    return textBlock(`${summaryPrefix}：已完成非形式化推导与审稿收敛（Tier 1 降级，未经 Lean 4 内核终验），结论卡路径：${cardPath}。`)
  }

  if (role === 'math') {
    assert(userTexts.some(m => m.includes(mathTask)), 'Math coordinator did not see supervisor assignment')
    assert(!toolNames.has('werden_math_referee_submit'), 'Coordinator must not hold referee submit tool')
    assert(!toolNames.has('werden_math_register_direction'), 'Coordinator must not hold explorer mutation tool')

    const expA = result('werden_domain_dispatch', 'expA')
    if (!expA) {
      return call('werden_domain_dispatch', { presetId: 'werden-math-explorer', task: branchATask }, 'expA')
    }
    const expB = result('werden_domain_dispatch', 'expB')
    if (!expB) {
      return call('werden_domain_dispatch', { presetId: 'werden-math-explorer', task: branchBTask }, 'expB')
    }

    const expBDone = userTexts.some(m => m.includes('explorer-branch-b-ready:'))
    const expADone = userTexts.some(m => m.includes('explorer-branch-a-ready:'))
    if (!expADone || !expBDone) {
      return textBlock('已派出探索分支 A/B；等待两路探索者登记方向并回报。')
    }

    const refDispatch = result('werden_domain_dispatch', 'ref')
    if (!refDispatch) {
      return call('werden_domain_dispatch', { presetId: 'werden-math-referee', task: refereeTask }, 'ref')
    }

    const refRelay = userTexts.findLast(m => m.includes('referee-finished:'))
    if (!refRelay) {
      return textBlock('已派发独立审稿人；等待审稿裁决。')
    }

    const stopped = result('werden_domain_stop')
    if (!stopped) {
      return call('werden_domain_stop', { stopAllExceptSessionId: expB.sessionId })
    }

    const card = result('werden_math_proof_card_emit')
    if (!card) {
      return call('werden_math_proof_card_emit', {
        title: 'Lagrange 恒等式与加权 Cauchy-Schwarz 不等式',
        statementLatex: '\\left(\\sum_{i=1}^n a_i b_i\\right)^2 \\le \\left(\\sum_{i=1}^n a_i^2\\right)\\left(\\sum_{i=1}^n b_i^2\\right)',
        proofSummary: '由白板引理 [M-1]，差值恒等于配对平方和非负和；本轮未启用 Lean 4 内核。',
      })
    }
    assert.equal(card.verified, false, 'Tier 1 card must never claim verified=true')
    assert.equal(card.degraded, true, 'Tier 1 card must declare degraded=true')

    if (!result('werden_report_to_supervisor')) {
      return call('werden_report_to_supervisor', {
        status: 'completed',
        summary: `math-proof-card: ${card.relativePath} tier=${card.audit.tier} score=${card.audit.score}`,
        artifacts: [card.relativePath],
      })
    }
    return textBlock('已收敛胜出分支、落盘结论卡并回报小准。')
  }

  if (role === 'math-explorer') {
    assert(!toolNames.has('werden_math_referee_submit'), 'Explorer must NEVER receive referee verdict tool')
    assert(!toolNames.has('werden_domain_dispatch'), 'Explorer must NEVER receive sub-delegation dispatch tool')
    const isBranchA = userTexts.some(m => m.includes(branchATask))
    const isBranchB = userTexts.some(m => m.includes(branchBTask))
    assert(isBranchA || isBranchB, 'Explorer did not receive a recognized branch task')

    if (isBranchA) {
      const reg = result('werden_math_register_direction')
      if (!reg) {
        return call('werden_math_register_direction', {
          title: '直接平方展开估计',
          approach: '展开交叉项并尝试算术几何平均放缩',
        })
      }
      if (!result('werden_report_to_supervisor')) {
        return call('werden_report_to_supervisor', {
          status: 'completed',
          summary: `explorer-branch-a-ready: directionId=${reg.direction?.id ?? 'dup'}`,
          artifacts: [],
        })
      }
      return textBlock('分支 A 已登记方向并回报总控。')
    }

    const reg = result('werden_math_register_direction')
    if (!reg) {
      return call('werden_math_register_direction', {
        title: 'Lagrange 恒等式正交分解',
        approach: '将差值显式写成所有配对平方和的非负形式',
      })
    }
    assert.equal(reg.registered, true, 'Branch B direction must register cleanly')
    const posted = result('werden_math_board_post')
    if (!posted) {
      return call('werden_math_board_post', {
        kind: 'lemma',
        directionId: reg.direction.id,
        title: 'Lagrange 平方和恒等式',
        body: '差值恒等于所有 i < j 的 (a_i b_j - a_j b_i)^2 之和。',
      })
    }
    const planned = result('werden_math_plan_publish')
    if (!planned) {
      return call('werden_math_plan_publish', {
        title: 'Lagrange 恒等式完整证明',
        strategy: '引用 [M-1] 直接完成非负性闭合',
        directionId: reg.direction.id,
        candidateLean: 'theorem lagrange_nonneg (x : Int) : 0 <= x * x := by\n  sorry',
        closedSteps: 2,
        openLeaves: 1,
      })
    }
    const state = result('werden_math_state_write')
    if (!state) {
      return call('werden_math_state_write', {
        markdown: '# STATE\n- 分支 B 已发布 [M-1] 与 Lagrange 方案，等待独立审稿人复核\n',
      })
    }
    const gate = result('werden_math_static_check')
    if (!gate) {
      return call('werden_math_static_check', {
        candidate: 'theorem lagrange_nonneg (x : Int) : 0 <= x * x := by\n  sorry',
        mode: 'partial',
        closedSteps: 2,
        openLeaves: 1,
      })
    }
    assert.equal(gate.staticGate.ok, true)
    if (!result('werden_report_to_supervisor')) {
      return call('werden_report_to_supervisor', {
        status: 'completed',
        summary: `explorer-branch-b-ready: directionId=${reg.direction.id} ref=${posted.entry.refKey}`,
        artifacts: [state.relativePath],
      })
    }
    return textBlock('分支 B 已完成探索、白板沉淀与静态门控检查并回报总控。')
  }

  assert.equal(role, 'math-referee', `Unexpected scripted math role: ${role}`)
  assert(!toolNames.has('werden_math_register_direction'), 'Referee must NEVER hold explorer register_direction tool')
  assert(!toolNames.has('werden_math_state_write'), 'Referee must NEVER hold state_write tool')
  assert(userTexts.some(m => m.includes(refereeTask)), 'Referee did not receive assignment')

  const board = result('werden_math_board_read')
  if (!board) return call('werden_math_board_read', {})
  const winning = board.directions.find(d => d.title.includes('Lagrange'))
  assert(winning, 'Referee did not observe Branch B Lagrange direction on shared board')

  const gate = result('werden_math_static_check')
  if (!gate) {
    return call('werden_math_static_check', {
      candidate: 'theorem lagrange_nonneg (x : Int) : 0 <= x * x := by\n  sorry',
      mode: 'partial',
    })
  }
  assert.equal(gate.staticGate.ok, true)

  const verdict = result('werden_math_referee_submit')
  if (!verdict) {
    return call('werden_math_referee_submit', {
      directionId: winning.id,
      verdict: 'complete',
      critique: 'Lagrange 恒等式分解无逻辑漏洞，静态反作弊通过；当前处于 Tier 1 降级状态。',
      finish: true,
    })
  }
  assert.equal(verdict.finished, true)

  if (!result('werden_report_to_supervisor')) {
    return call('werden_report_to_supervisor', {
      status: 'completed',
      summary: `referee-finished: winning=${winning.id} stop=${verdict.siblingSessionIdsToStop.join(',')}`,
      artifacts: [],
    })
  }
  return textBlock('独立审稿已完成封板并回报总控。')
}

async function* chunks(block, signal) {
  signal?.throwIfAborted()
  const isTool = block.type === 'tool-call'
  yield { type: 'block-start', index: 0, blockType: block.type }
  yield isTool
    ? { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
    : { type: 'text-delta', index: 0, text: block.text }
  yield { type: 'block-end', index: 0, block }
  yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
  yield { type: 'finish', reason: { kind: isTool ? 'tool-calls' : 'stop' } }
}

function roleForPreset(presetId) {
  if (presetId === 'werden-supervisor') return 'supervisor'
  if (presetId === 'werden-math') return 'math'
  if (presetId === 'werden-math-explorer') return 'math-explorer'
  if (presetId === 'werden-math-referee') return 'math-referee'
  if (presetId === 'werden-smoke-math-reader') return 'custom-child'
  throw new Error(`Unexpected preset in math smoke cycle: ${presetId}`)
}

export async function runScriptedMathCycle(ctx) {
  const root = await realpath(process.cwd())
  assert.match(basename(root), /^werden-smoke-[\w-]+$/)
  assert.equal(await realpath(ctx.profileContext.home), join(root, 'dsh'))
  assert(!process.env.DEEPSEEK_API_KEY)
  const ws = ctx.werdenWorkspace
  const topicId = randomUUID()
  const calls = []
  const customTask = '请读结论卡的标题。'
  let error

  ws.upsertTopic({ id: topicId, slug: 'math-smoke', title: '数学三角色互通真宿主冒烟', phase: 'ideating', updatedAt: Date.now() })

  const off = ctx.on('llm/stream', options => {
    try {
      if (options.purpose) return chunks(textBlock('Scripted auxiliary reply'), options.signal)
      const binding = ws.getBinding(options.sessionId)
      assert.equal(binding?.topicId, topicId, 'Unexpected session on isolated math mock wire')
      const role = roleForPreset(binding.presetId)
      let block
      if (role === 'custom-child') {
        assert(options.messages.some(message => message.role === 'user' && messageText(message).includes(customTask)))
        assert(!options.tools.some(tool => tool.name === 'werden_domain_dispatch'))
        block = textBlock('自建子智能体收到受管会话任务。')
      } else block = mathReply(role, options)
      calls.push({ sessionId: options.sessionId, role, action: block.name ?? 'assistant-text' })
      return chunks(block, options.signal)
    } catch (e) {
      error ??= e
      throw e
    }
  })

  try {
    const { sessionId: parent } = await ctx.werdenAgents.ensureSession({ topicId, presetId: 'werden-supervisor' })
    const signal = AbortSignal.timeout(75000)
    await ctx.sessionController.prompt(
      { sessionId: parent, requestId: randomUUID(), mode: 'queue', content: [textBlock(mathQuestion)] },
      signal,
    )
    const rows = id => ctx.agents.get(id)?.session.snapshotEvents() ?? []
    const transcript = id => rows(id).filter(e => e.type === 'assistant/message').map(e => messageText(e.data.message))

    while (!transcript(parent).some(s => s.startsWith(summaryPrefix))) {
      if (error) throw error
      assert(!signal.aborted, `Timed out waiting for supervisor math summary; calls=${JSON.stringify(calls)}`)
      await delay(100)
    }

    const bindings = ws.listBindings().filter(b => b.topicId === topicId)
    const mathCoord = bindings.find(b => b.presetId === 'werden-math' && b.parentSessionId === parent)
    assert(mathCoord, 'Missing werden-math coordinator session')
    const explorers = bindings.filter(b => b.presetId === 'werden-math-explorer' && b.parentSessionId === mathCoord.sessionId)
    const referees = bindings.filter(b => b.presetId === 'werden-math-referee' && b.parentSessionId === mathCoord.sessionId)
    assert.equal(explorers.length, 2, 'Expected exactly 2 explorer branches')
    assert.equal(referees.length, 1, 'Expected exactly 1 independent referee')

    const cardFullPath = join(ws.topicDir('math-smoke'), 'math', mathCoord.sessionId, 'PROOF-CARD.md')
    const cardMd = await readFile(cardFullPath, 'utf8')
    assert(cardMd.includes('$$'), 'PROOF-CARD.md must include KaTeX formula block')
    assert(cardMd.includes('P7 红线'), 'PROOF-CARD.md must carry P7 non-formal degradation banner')

    const base = ws.agents.get('werden-ideation')
    const custom = ws.agents.save({ ...base, id: 'werden-smoke-math-reader', kind: 'custom', name: '证明草稿读者', plugins: [],
      hierarchy: { parentAgentId: 'werden-math' } }, 0)
    assert.equal(ws.agents.getHierarchy(custom.id).depth, 2)
    assert.throws(() => ctx.werdenAgents.dispatch(parent, { presetId: custom.id, task: '越级派活' }), { code: 'DISPATCH_SCOPE' })
    const child = ctx.werdenAgents.dispatch(mathCoord.sessionId, { presetId: custom.id, task: customTask })
    while (!transcript(child.sessionId).includes('自建子智能体收到受管会话任务。')) {
      if (error) throw error
      assert(!signal.aborted, `Timed out waiting for custom math child: ${JSON.stringify(ws.getOperation(child.opId))}`)
      await delay(100)
    }
    const customSession = ctx.agents.get(child.sessionId).session
    assert.equal(customSession.header.agentPreset, custom.id)
    assert.equal(ws.getBinding(child.sessionId).parentSessionId, mathCoord.sessionId)

    const summary = transcript(parent).find(s => s.startsWith(summaryPrefix))
    return {
      model: 'scripted-math (no external inference)',
      supervisor: parent,
      coordinator: mathCoord.sessionId,
      explorers: explorers.map(e => e.sessionId),
      referee: referees[0].sessionId,
      customChild: customSession.id,
      proofCardPath: `topics/math-smoke/math/${mathCoord.sessionId}/PROOF-CARD.md`,
      summary,
      callCount: calls.length,
    }
  } finally {
    off()
  }
}
