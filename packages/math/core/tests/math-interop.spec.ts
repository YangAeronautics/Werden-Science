import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as mathPlugin from '../src/index.ts'
import { checkCounterexampleWithCalc, verifyMathProof } from '../src/verifier.ts'

interface FakeAgentEnv {
  readonly id: string
  readonly tools: Map<string, ToolDefinition>
  readonly skills: Map<string, { name: string; content: string }>
  readonly contexts: Array<{ name: string; text: () => string }>
  readonly sections: Array<{ name: string; text: string | ((arg: { scope: unknown }) => string) }>
  readonly ctx: Context
}

function makeFakeAgentEnv(id: string): FakeAgentEnv {
  const tools = new Map<string, ToolDefinition>()
  const skills = new Map<string, { name: string; content: string }>()
  const contexts: Array<{ name: string; text: () => string }> = []
  const sections: Array<{ name: string; text: string | ((arg: { scope: unknown }) => string) }> = []
  const agentCtx = {
    on: () => () => {},
    tools: {
      register: (tool: ToolDefinition) => {
        tools.set(tool.name, tool)
        return () => {
          tools.delete(tool.name)
        }
      },
      guard: () => () => {},
      get: (name: string) => tools.get(name),
    },
    skills: {
      register: (skill: { name: string; content: string }) => {
        skills.set(skill.name, skill)
        return () => {
          skills.delete(skill.name)
        }
      },
    },
    systemPrompt: {
      section: (entry: { name: string; text: string | ((arg: { scope: unknown }) => string) }) => {
        sections.push(entry)
        return () => {
          const i = sections.indexOf(entry)
          if (i >= 0) sections.splice(i, 1)
        }
      },
      context: (entry: { name: string; text: () => string }) => {
        contexts.push(entry)
        return () => {
          const i = contexts.indexOf(entry)
          if (i >= 0) contexts.splice(i, 1)
        }
      },
    },
  } as unknown as Context
  return { id, tools, skills, contexts, sections, ctx: agentCtx }
}

describe('@werden-science/dsh-math multi-agent interop, role isolation, 3-tier verification, and zero-residual unload', () => {
  const dirs: string[] = []

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  async function bootRig(mathConfig?: Partial<mathPlugin.Config>, extraTools?: Map<string, { execute: (...args: unknown[]) => Promise<Record<string, unknown>> }>) {
    const root = mkdtempSync(join(tmpdir(), 'werden-math-interop-'))
    dirs.push(root)
    const ctx = new Context()
    const createdSessions: Array<{ sessionId: string; agentPreset: string }> = []
    const cancelledSessions: string[] = []
    const prompts: Array<{ sessionId: string; text: string }> = []
    const liveAgents = new Map<string, FakeAgentEnv>()

    ctx.provide('workspaceRegistry', {
      create: async () => ({ id: 'math-ws' }),
    } as never)

    ctx.provide('sessionController', {
      create: async (req: { sessionId: string; agentPreset: string }) => {
        createdSessions.push({ sessionId: req.sessionId, agentPreset: req.agentPreset })
        return { sessionId: req.sessionId, agentPreset: req.agentPreset }
      },
      prompt: async (req: { sessionId: string; content: Array<{ text: string }> }) => {
        prompts.push({ sessionId: req.sessionId, text: req.content.map(c => c.text).join('\n') })
        return { ok: true }
      },
      cancel: async (req: { sessionId: string }) => {
        cancelledSessions.push(req.sessionId)
        return { ok: true }
      },
      events: async () => ({ records: [], hasMore: false }),
      state: async () => ({ running: false }),
    } as never)

    ctx.provide('agents', {
      list: () => [...liveAgents.values()].map(a => ({ id: a.id, ctx: a.ctx })),
      get: (id: string) => {
        const found = liveAgents.get(id)
        return found ? { id: found.id, ctx: found.ctx, session: { header: {} } } : undefined
      },
    } as never)

    if (extraTools) {
      ctx.provide('tools', {
        get: (name: string) => extraTools.get(name),
      } as never)
    }

    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    const mathFiber = ctx.plugin(mathPlugin, mathConfig ?? {})
    await mathFiber.await()

    const attachAgent = (sessionId: string) => {
      const env = makeFakeAgentEnv(sessionId)
      liveAgents.set(sessionId, env)
      ;(ctx as unknown as { emit(ev: string, payload: unknown): void }).emit('agent/created', {
        agent: { id: env.id, ctx: env.ctx },
      })
      return env
    }

    const detachAgent = (sessionId: string) => {
      const env = liveAgents.get(sessionId)
      if (!env) return
      liveAgents.delete(sessionId)
      ;(ctx as unknown as { emit(ev: string, payload: unknown): void }).emit('agent/disposed', {
        agent: { id: env.id, ctx: env.ctx },
      })
    }

    const ws = ctx.werdenWorkspace
    ws.upsertTopic({
      id: 'topic-1',
      slug: 'cauchy-bounds',
      title: 'Cauchy-Schwarz 精化上界',
      phase: 'ideating',
      updatedAt: Date.now(),
    })

    return {
      root,
      ctx,
      ws,
      mathFiber,
      createdSessions,
      cancelledSessions,
      prompts,
      attachAgent,
      detachAgent,
    }
  }

  it('executes 4-session flow (supervisor -> math -> 2 explorers + referee), enforces strict tool/skill isolation, halts losing sibling on finish=true, and unloads cleanly', async () => {
    const calcExecute = vi.fn(async (args: { expression: string }) => {
      if (args.expression.includes('3^2 + 4^2')) return { exact: '25', decimal: '25' }
      return { exact: '99', decimal: '99' }
    })
    const rig = await bootRig({}, new Map([['calc_eval', { execute: calcExecute as never }]]))

    try {
      const { ctx, ws, attachAgent, cancelledSessions, mathFiber } = rig
      const orch = ctx.werdenAgents
      const execFor = (sessionId: string): ToolRunContext => ({
        agent: { id: sessionId },
        signal: new AbortController().signal,
      })

      // 1. Supervisor creates session and dispatches `werden-math` coordinator.
      const sup = await orch.ensureSession({ presetId: 'werden-supervisor', topicId: 'topic-1' })
      const supEnv = attachAgent(sup.sessionId)
      const supContextText = supEnv.contexts.map(c => c.text()).join('\n')
      expect(supContextText).toContain('werden-math（数学研究分身')
      expect(supContextText).not.toContain('werden-math-explorer')
      expect(supContextText).not.toContain('werden-math-referee')

      // Ordinary unbound DSH session gets ZERO math tools and ZERO math skills.
      const ordinaryEnv = attachAgent('ordinary-dsh-session')
      expect(ordinaryEnv.tools.size).toBe(0)
      expect(ordinaryEnv.skills.size).toBe(0)

      // Literature specialist session gets ZERO math tools and ZERO math skills.
      const litOff = orch.registerSpecialistDomain({
        presetId: 'werden-literature',
        nodeKind: 'survey',
        promptSection: 'literature domain',
        skills: [],
        tools: [],
      })
      const lit = await orch.ensureSession({ presetId: 'werden-literature', topicId: 'topic-1' })
      const litEnv = attachAgent(lit.sessionId)
      expect([...litEnv.tools.keys()].some(n => n.startsWith('werden_math_'))).toBe(false)
      expect(litEnv.skills.has('math-proof-protocol')).toBe(false)
      litOff()

      // Supervisor dispatches `werden-math`.
      const mathTicket = orch.dispatch(sup.sessionId, {
        presetId: 'werden-math',
        topicId: 'topic-1',
        task: '证明加权 Cauchy-Schwarz 精化界并输出结论卡',
      })
      await orch.drain()
      const mathEnv = attachAgent(mathTicket.sessionId)

      // Coordinator has domain dispatch tools, coordinator math tools, and math domain skills; NO explorer/referee mutation tools.
      expect(mathEnv.tools.has('werden_domain_dispatch')).toBe(true)
      expect(mathEnv.tools.has('werden_domain_stop')).toBe(true)
      expect(mathEnv.tools.has('werden_math_proof_card_emit')).toBe(true)
      expect(mathEnv.tools.has('werden_math_salvage')).toBe(true)
      expect(mathEnv.tools.has('werden_math_referee_submit')).toBe(false)
      expect(mathEnv.tools.has('werden_math_register_direction')).toBe(false)
      expect(mathEnv.skills.has('math-proof-protocol')).toBe(true)
      expect(mathEnv.skills.has('lean-anti-gaming')).toBe(true)
      expect(mathEnv.contexts.map(c => c.text()).join('\n')).toContain('werden-math-explorer')
      expect(mathEnv.contexts.map(c => c.text()).join('\n')).toContain('werden-math-referee')

      // 2. Coordinator dispatches 2 explorer branches + 1 independent referee via `werden_domain_dispatch`.
      const domainDispatch = mathEnv.tools.get('werden_domain_dispatch')!
      const branchA = (await domainDispatch.execute(
        { presetId: 'werden-math-explorer', task: '分支 A：直接平方展开尝试' },
        execFor(mathTicket.sessionId),
      )) as { sessionId: string }
      const branchB = (await domainDispatch.execute(
        { presetId: 'werden-math-explorer', task: '分支 B：Lagrange 恒等式正交分解' },
        execFor(mathTicket.sessionId),
      )) as { sessionId: string }
      const refTicket = (await domainDispatch.execute(
        { presetId: 'werden-math-referee', task: '独立复核候选分支并给出两轮裁决' },
        execFor(mathTicket.sessionId),
      )) as { sessionId: string }
      await orch.drain()

      const expAEnv = attachAgent(branchA.sessionId)
      const expBEnv = attachAgent(branchB.sessionId)
      const refEnv = attachAgent(refTicket.sessionId)

      // Physical tool isolation: explorer cannot self-referee or spawn depth-3 subagents; referee cannot register directions!
      expect(expAEnv.tools.has('werden_math_register_direction')).toBe(true)
      expect(expAEnv.tools.has('werden_math_referee_submit')).toBe(false)
      expect(expAEnv.tools.has('werden_domain_dispatch')).toBe(false)
      expect(refEnv.tools.has('werden_math_referee_submit')).toBe(true)
      expect(refEnv.tools.has('werden_math_register_direction')).toBe(false)
      expect(refEnv.tools.has('werden_math_state_write')).toBe(false)

      // Depth-3 dispatch from explorer is blocked at orchestrator level.
      expect(() =>
        orch.dispatch(branchA.sessionId, { presetId: 'werden-math-explorer', task: '深度 3 越界' }),
      ).toThrow(expect.objectContaining({ code: 'NOT_SUPERVISOR' }))

      // 3. Explorers register distinct directions on the AUTOMATICALLY SHARED board (no manual boardId passed!).
      const regA = (await expAEnv.tools.get('werden_math_register_direction')!.execute(
        { title: '直接平方展开估计', approach: '把全部交叉项按算术几何不等式逐项放缩' },
        execFor(branchA.sessionId),
      )) as { registered: boolean; scopeId: string; direction: { id: string } }
      expect(regA.registered).toBe(true)
      expect(regA.scopeId).toBe(mathTicket.sessionId)

      const regB = (await expBEnv.tools.get('werden_math_register_direction')!.execute(
        { title: 'Lagrange 恒等式正交分解', approach: '将差值显式写成配对平方和非负形式' },
        execFor(branchB.sessionId),
      )) as { registered: boolean; scopeId: string; direction: { id: string } }
      expect(regB.registered).toBe(true)
      expect(regB.scopeId).toBe(mathTicket.sessionId)

      // Explorer B posts lemma, publishes plan, updates STATE.md, runs Tier 1 static check and Tier 2 calc counterexample check.
      const postB = (await expBEnv.tools.get('werden_math_board_post')!.execute(
        {
          kind: 'lemma',
          directionId: regB.direction.id,
          title: 'Lagrange 平方和恒等式',
          body: '差值可恒等改写为所有 i < j 的 (a_i b_j - a_j b_i)^2 之和。',
        },
        execFor(branchB.sessionId),
      )) as { entry: { refKey: string } }
      expect(postB.entry.refKey).toBe('M-1')

      await expBEnv.tools.get('werden_math_plan_publish')!.execute(
        {
          title: 'Lagrange 恒等式完整证明',
          strategy: '基于 [M-1] 直接推出非负性并闭合等号条件',
          directionId: regB.direction.id,
          candidateLean: 'theorem lagrange_nonneg (x : Int) : 0 <= x * x := by\n  sorry',
          closedSteps: 2,
          openLeaves: 1,
        },
        execFor(branchB.sessionId),
      )

      const stateSaved = (await expBEnv.tools.get('werden_math_state_write')!.execute(
        { markdown: '# STATE\n- 分支 B 已建立 [M-1]，待审稿人复核\n' },
        execFor(branchB.sessionId),
      )) as { lineCount: number }
      expect(stateSaved.lineCount).toBe(2)

      // Tier 2 symbolic counterexample probe via runtime `calc_eval` (zero compile-time import of dsh-calc).
      const calcRes = (await expBEnv.tools.get('werden_math_counterexample_check')!.execute(
        { expression: '3^2 + 4^2', expectedValue: '25' },
        execFor(branchB.sessionId),
      )) as { calcAvailable: boolean; matchesExpected: boolean; audit: { tier: string; verified: boolean; degraded: boolean; evidenceClass: string } }
      expect(calcRes).toMatchObject({
        calcAvailable: true,
        matchesExpected: true,
        audit: {
          tier: 'tier2_symbolic',
          verified: false,
          degraded: true,
          evidenceClass: 'symbolic_checked',
        },
      })

      // 4. Independent referee reads shared board automatically and runs 2-strike on Branch A, then approves Branch B with finish=true.
      const boardSeenByRef = (await refEnv.tools.get('werden_math_board_read')!.execute(
        {},
        execFor(refTicket.sessionId),
      )) as { scopeId: string; directions: unknown[]; entries: unknown[] }
      expect(boardSeenByRef.scopeId).toBe(mathTicket.sessionId)
      expect(boardSeenByRef.directions).toHaveLength(2)

      const submitReferee = refEnv.tools.get('werden_math_referee_submit')!
      const s1 = (await submitReferee.execute(
        {
          directionId: regA.direction.id,
          verdict: 'minor_gap',
          critique: '交叉项系数的对称性未说明',
          gaps: [{ location: 'Step 2', detail: '缺少对称化因子 1/2', severity: 'minor' }],
        },
        execFor(refTicket.sessionId),
      )) as { direction: { status: string }; deadEndRecorded: boolean }
      expect(s1.direction.status).toBe('needs_revision')

      const s2 = (await submitReferee.execute(
        {
          directionId: regA.direction.id,
          verdict: 'fatal_gap',
          critique: '放缩上界比原目标严格更松，无法闭合',
        },
        execFor(refTicket.sessionId),
      )) as { direction: { status: string }; deadEndRecorded: boolean }
      expect(s2.direction.status).toBe('abandoned')
      expect(s2.deadEndRecorded).toBe(true)

      // Branch C starts and stays active so we can verify finish=true halts active sibling branches!
      const branchC = (await domainDispatch.execute(
        { presetId: 'werden-math-explorer', task: '分支 C：二次型判别式路径' },
        execFor(mathTicket.sessionId),
      )) as { sessionId: string }
      await orch.drain()
      const expCEnv = attachAgent(branchC.sessionId)
      await expCEnv.tools.get('werden_math_register_direction')!.execute(
        { title: '二次型判别式非正法', approach: '构造关于实参数 t 的二次函数判别式' },
        execFor(branchC.sessionId),
      )

      const win = (await submitReferee.execute(
        {
          directionId: regB.direction.id,
          verdict: 'complete',
          critique: 'Lagrange 恒等式分解无漏洞，等号条件充要。',
          finish: true,
        },
        execFor(refTicket.sessionId),
      )) as { finished: boolean; siblingSessionIdsToStop: string[] }
      expect(win.finished).toBe(true)
      expect(win.siblingSessionIdsToStop).toEqual([branchC.sessionId])

      // 5. Coordinator stops losing active sibling branches via `werden_domain_stop`.
      const stopRes = (await mathEnv.tools.get('werden_domain_stop')!.execute(
        { stopAllExceptSessionId: branchB.sessionId },
        execFor(mathTicket.sessionId),
      )) as { stopped: string[] }
      expect(stopRes.stopped).toContain(branchC.sessionId)
      expect(stopRes.stopped).not.toContain(branchB.sessionId)
      expect(cancelledSessions).toContain(branchC.sessionId)

      // 6. Coordinator emits KaTeX Proof Card: fabricated literature citation is blocked; clean card writes PROOF-CARD.md with P7 banner.
      const emitCard = mathEnv.tools.get('werden_math_proof_card_emit')!
      await expect(
        emitCard.execute(
          {
            title: '试图伪造文献锚点',
            statementLatex: 'a^2 + b^2 \\ge 2ab',
            proofSummary: '参见 [[cite:fake-anchor-1]]',
          },
          execFor(mathTicket.sessionId),
        ),
      ).rejects.toMatchObject({ code: 'FABRICATED_CITATION_FORBIDDEN' })

      const card = (await emitCard.execute(
        {
          title: 'Lagrange 恒等式与加权 Cauchy-Schwarz 界',
          statementLatex: '\\left(\\sum_{i=1}^n a_i b_i\\right)^2 \\le \\left(\\sum_{i=1}^n a_i^2\\right)\\left(\\sum_{i=1}^n b_i^2\\right)',
          proofSummary: '由白板引理 [M-1]，差值恒等于所有配对平方和，故恒非负。',
          directionId: regB.direction.id,
        },
        execFor(mathTicket.sessionId),
      )) as { path: string; verified: boolean; degraded: boolean; audit: { score: number; evidenceClass: string } }
      expect(card.verified).toBe(false)
      expect(card.degraded).toBe(true)
      expect(card.audit.score).toBe(0.9)
      expect(card.audit.evidenceClass).toBe('informal_unaudited')
      expect(existsSync(card.path)).toBe(true)
      const cardMd = readFileSync(card.path, 'utf8')
      expect(cardMd).toContain('$$')
      expect(cardMd).toContain('P7 红线')
      expect(cardMd).toContain('[M-1]')

      // Distill cited memory & salvage also work cleanly from coordinator.
      const digest = (await mathEnv.tools.get('werden_math_memory_distill')!.execute(
        {},
        execFor(mathTicket.sessionId),
      )) as { containsUnauditedInference: boolean; facts: Array<{ refKey: string }> }
      expect(digest.containsUnauditedInference).toBe(true)
      expect(digest.facts[0]?.refKey).toBe('M-1')

      // 7. Custom preset mounting `werden-math` plugin inherits coordinator domain cleanly.
      const baseMath = ws.agents.get('werden-math')!
      const customMath = ws.agents.save(
        {
          ...baseMath,
          id: 'werden-custom-algebra',
          name: '代数专精总控',
          kind: 'custom',
          baseBuiltinId: 'werden-math',
          plugins: ['werden-math'],
        },
        0,
      )
      const customDomain = orch.domainFor(customMath)
      expect(customDomain.delegatablePresets).toEqual(['werden-math-explorer', 'werden-math-referee'])
      expect(customDomain.tools.some(t => t.name === 'werden_math_proof_card_emit')).toBe(true)

      // 8. Disposing `@werden-science/dsh-math` fiber leaves ZERO residual domains or session tools.
      await mathFiber.dispose()
      expect(orch.listDomains().some(d => d.presetId.startsWith('werden-math'))).toBe(false)
      expect(mathEnv.tools.size).toBe(0)
      expect(expBEnv.tools.size).toBe(0)
      expect(refEnv.tools.size).toBe(0)
    } finally {
      await rig.ctx.fiber.dispose()
    }
  })

  it('verifies Tier 1 default degrade, Tier 2 missing calc_eval degrade, Tier 3 kernel accept/error/ENOENT/AbortSignal', async () => {
    const signal = new AbortController().signal
    const cleanLean = 'theorem add_zero (n : Nat) : n + 0 = n := by\n  rfl'

    // Tier 1 default (no Lean binary configured)
    const t1 = await verifyMathProof({ candidate: cleanLean, signal })
    expect(t1.audit).toMatchObject({
      tier: 'tier1_static_referee',
      verdict: 'complete',
      verified: false,
      degraded: true,
      score: 0.9,
      evidenceClass: 'informal_unaudited',
      reason: 'LEAN_UNAVAILABLE_STATIC_AND_REFEREE_ONLY',
    })

    // Tier 2 degraded when calc_eval absent
    const t2Missing = await checkCounterexampleWithCalc({ expression: '2 + 2', signal })
    expect(t2Missing).toMatchObject({
      calcAvailable: false,
      audit: {
        tier: 'tier1_static_referee',
        verified: false,
        degraded: true,
        reason: 'CALC_TOOL_UNAVAILABLE',
      },
    })

    // Tier 3 real ENOENT executable degrades explicitly to Tier 1
    const t3Missing = await verifyMathProof(
      { candidate: cleanLean, signal },
      { leanCommand: '/nonexistent-werden-lean-binary-404' },
    )
    expect(t3Missing.audit).toMatchObject({
      tier: 'tier1_static_referee',
      verified: false,
      degraded: true,
      score: 0.9,
    })
    expect(t3Missing.audit.reason).toContain('LEAN_COMMAND_UNAVAILABLE')

    const t3Incomplete = await verifyMathProof({ candidate: cleanLean, signal }, {
      leanCommand: 'incomplete-lean',
      execRunner: async () => {
        throw Object.assign(new Error('exit 1'), {
          stdout: "Candidate.lean:1:0: error: object file 'lib/lean/Init.olean' of module Init does not exist",
        })
      },
    })
    expect(t3Incomplete.audit).toMatchObject({
      tier: 'tier1_static_referee',
      verified: false,
      degraded: true,
      reason: 'LEAN_STDLIB_UNAVAILABLE',
    })

    // Tier 3 exit-0 with zero sorries achieves verified=true, score=1.0, formal_verified, and extracts unused variable warnings
    const t3Pass = await verifyMathProof(
      { candidate: cleanLean, signal },
      {
        leanCommand: 'fake-lean',
        execRunner: async () => ({ stdout: '', stderr: "warning: unused variable `h_aux`" }),
      },
    )
    expect(t3Pass.audit).toMatchObject({
      tier: 'tier3_lean_kernel',
      verdict: 'complete',
      verified: true,
      degraded: false,
      score: 1.0,
      evidenceClass: 'formal_verified',
      reason: null,
    })
    expect(t3Pass.unusedVariables).toEqual(['h_aux'])

    // Tier 3 elaboration error classifies into 11 error classes with repairable flag
    const t3Err = await verifyMathProof(
      { candidate: cleanLean, signal },
      {
        leanCommand: 'fake-lean',
        execRunner: async () => {
          const err = new Error('exit 1') as NodeJS.ErrnoException & { stderr: string }
          err.stderr = 'Type mismatch\n  expression has type Nat\nomega could not prove the goal'
          throw err
        },
      },
    )
    expect(t3Err.audit).toMatchObject({
      tier: 'tier3_lean_kernel',
      verdict: 'errors',
      verified: false,
      score: 0.05,
      repairable: true,
      errorClasses: ['type_mismatch', 'automation_failed'],
    })

    // AbortSignal propagates AbortError cleanly without being swallowed
    const aborted = new AbortController()
    aborted.abort(new DOMException('cancelled by user', 'AbortError'))
    await expect(verifyMathProof({ candidate: cleanLean, signal: aborted.signal })).rejects.toMatchObject({
      name: 'AbortError',
    })

    const rig = await bootRig()
    try {
      const domains = rig.ctx.werdenAgents.listDomains()
      expect(domains.find(d => d.presetId === 'werden-math')?.promptSection).toContain('werden_math_')
      expect(domains.find(d => d.presetId === 'werden-math-explorer')?.promptSection).toContain('werden_math_')
      expect(domains.find(d => d.presetId === 'werden-math-referee')?.promptSection).toContain('werden_math_referee_submit')
    } finally {
      await rig.mathFiber.dispose()
      await rig.ctx.fiber.dispose()
    }
  })
})
