import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, describe, expect, it } from 'vitest'
import { MathWorkingDocAdapter } from '../src/working-doc-adapter.ts'
import { MathBoardStore, safeScopeSegment } from '../src/board-store.ts'
import { MathPlanAndMemoryStore } from '../src/plan-and-memory.ts'

describe('MathBoardStore and MathPlanAndMemoryStore (Ultramath board, 2-strike referee, plans, salvage, cited memory)', () => {
  const dirs: string[] = []

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  async function setup(maxBoardBytes?: number) {
    const root = mkdtempSync(join(tmpdir(), 'werden-math-board-'))
    dirs.push(root)
    const ctx = new Context()
    await ctx.plugin(workspace, { dataRoot: root }).await()
    ctx.werdenWorkspace.upsertTopic({
      id: 'topic-math',
      slug: 'harmonic-bounds',
      title: '调和级数上界与特征值估计',
      phase: 'ideating',
      updatedAt: Date.now(),
    })
    const board = new MathBoardStore(ctx.werdenWorkspace, maxBoardBytes)
    const planMemory = new MathPlanAndMemoryStore(board)
    return { ctx, board, planMemory }
  }


  it('keeps math drafts in the same working document across edits, separated by scope', async () => {
    const { ctx } = await setup()
    try {
      const adapter = new MathWorkingDocAdapter(ctx.werdenWorkspace)
      const first = adapter.write('topic-math', 's1', 'note', '第一版', 'plan.md')
      const second = adapter.write('topic-math', 's1', 'note', '第二版', 'plan.md')
      expect(second).toMatchObject({ docId: first.docId, revision: 2 })
      expect(adapter.read('topic-math', 's1', 'note')).toBe('第二版')
      expect(adapter.read('topic-math', 's2', 'note')).toBeUndefined()
      expect(() => adapter.read('topic-math', '../s1', 'note')).toThrow(/scope/)
    } finally { await ctx.fiber.dispose() }
  })

  it('deduplicates directions across active branches and historical dead ends in both Chinese and English', async () => {
    const { ctx, board } = await setup()
    try {
      const d1 = board.registerDirection({
        topicId: 'topic-math',
        scopeId: 'scope-1',
        title: '柯西施瓦茨不等式分段放缩',
        approach: '利用柯西施瓦茨不等式对二进区间求和进行分段放缩估计',
        ownerSessionId: 'exp-1',
      })
      expect(d1.registered).toBe(true)

      // Near-duplicate Chinese direction blocked against active branch.
      const dupZh = board.registerDirection({
        topicId: 'topic-math',
        scopeId: 'scope-1',
        title: '柯西施瓦茨不等式分段放缩方案',
        approach: '采用柯西施瓦茨不等式对二进区间求和做分段放缩估计',
        ownerSessionId: 'exp-2',
      })
      expect(dupZh.registered).toBe(false)
      expect(dupZh.duplicateOf?.status).toBe('active')

      // Distinct English direction succeeds.
      const d2 = board.registerDirection({
        topicId: 'topic-math',
        scopeId: 'scope-1',
        title: 'Euler Maclaurin asymptotic expansion',
        approach: 'Apply Euler Maclaurin summation formula with Bernoulli remainder bounds',
        ownerSessionId: 'exp-2',
      })
      expect(d2.registered).toBe(true)

      // 2-strike rejection turns d1 into abandoned + dead_end entry.
      const strike1 = board.recordRefereeVerdict({
        topicId: 'topic-math',
        scopeId: 'scope-1',
        directionId: d1.direction!.id,
        verdict: 'minor_gap',
        critique: '二进分段端点常数漏掉 1/2 项',
        gaps: [{ location: 'Lemma 2', detail: '端点索引偏移 1', severity: 'minor' }],
        authorSessionId: 'ref-1',
      })
      expect(strike1.direction.status).toBe('needs_revision')
      expect(strike1.deadEndRecorded).toBe(false)

      const strike2 = board.recordRefereeVerdict({
        topicId: 'topic-math',
        scopeId: 'scope-1',
        directionId: d1.direction!.id,
        verdict: 'fatal_gap',
        critique: '放缩后上界发散，无法收敛到目标常数',
        gaps: [{ location: 'Main inequality', detail: '对数因子发散', severity: 'fatal' }],
        authorSessionId: 'ref-1',
      })
      expect(strike2.direction.status).toBe('abandoned')
      expect(strike2.deadEndRecorded).toBe(true)

      // Re-proposing a direction similar to the abandoned dead end is STILL blocked!
      const retryDeadEnd = board.registerDirection({
        topicId: 'topic-math',
        scopeId: 'scope-1',
        title: '柯西施瓦茨不等式分段放缩',
        approach: '利用柯西施瓦茨不等式对二进区间求和进行分段放缩估计',
        ownerSessionId: 'exp-3',
      })
      expect(retryDeadEnd.registered).toBe(false)
      expect(retryDeadEnd.duplicateOf?.status).toBe('abandoned')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('seals board on complete + finish=true and returns sibling explorer sessions to halt', async () => {
    const { ctx, board } = await setup()
    try {
      const branchA = board.registerDirection({
        topicId: 'topic-math',
        scopeId: 'scope-finish',
        title: 'Direct induction on n',
        approach: 'Strong induction over natural numbers using elementary algebra',
        ownerSessionId: 'exp-A',
      })
      const branchB = board.registerDirection({
        topicId: 'topic-math',
        scopeId: 'scope-finish',
        title: 'Generating function contour integral',
        approach: 'Cauchy residue theorem on generating function poles',
        ownerSessionId: 'exp-B',
      })
      const branchC = board.registerDirection({
        topicId: 'topic-math',
        scopeId: 'scope-finish',
        title: 'Spectral matrix trace inequality',
        approach: 'Positive semidefinite operator trace monotonicity',
        ownerSessionId: 'exp-C',
      })
      expect(branchA.registered && branchB.registered && branchC.registered).toBe(true)

      const win = board.recordRefereeVerdict({
        topicId: 'topic-math',
        scopeId: 'scope-finish',
        directionId: branchB.direction!.id,
        verdict: 'complete',
        critique: '所有留数界与余项估计均严密闭合。',
        finish: true,
        authorSessionId: 'ref-1',
      })
      expect(win.finished).toBe(true)
      expect(win.direction.status).toBe('accepted')
      expect(win.siblingSessionIdsToStop).toEqual(['exp-A', 'exp-C'])

      // Board is sealed against further direction registrations.
      expect(() =>
        board.registerDirection({
          topicId: 'topic-math',
          scopeId: 'scope-finish',
          title: 'Late branch D',
          approach: 'Probabilistic method',
          ownerSessionId: 'exp-D',
        }),
      ).toThrow(expect.objectContaining({ code: 'BOARD_SEALED' }))
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('enforces the 44 KiB board cap without silent drops, <=60-line STATE.md, secret guard, safe scopes, and concurrency', async () => {
    const { ctx, board } = await setup(4_096)
    try {
      // Safe scope traversal rejected
      expect(() => safeScopeSegment('../escape')).toThrow(expect.objectContaining({ code: 'INVALID_SCOPE_ID' }))

      // <=60-line STATE.md enforced
      expect(() =>
        board.writeState('topic-math', 's1', Array.from({ length: 61 }, (_, i) => `- line ${i + 1}`).join('\n')),
      ).toThrow(expect.objectContaining({ code: 'STATE_TOO_LONG' }))

      const savedState = board.writeState('topic-math', 's1', '# STATE\n- proved lemma [M-1]\n')
      expect(savedState.lineCount).toBe(2)
      expect(board.readState('topic-math', 's1')).toContain('[M-1]')

      // Linear secret guard intercepts credential leaks
      expect(() =>
        board.postEntry({
          topicId: 'topic-math',
          scopeId: 's1',
          kind: 'finding',
          title: 'Leaked key',
          body: `key = ${'sk-' + '1234567890abcdefghijklmnop'}`,
          authorSessionId: 'exp-1',
        }),
      ).toThrow(expect.objectContaining({ code: 'SECRET_DETECTED' }))

      // Concurrent serialized writes preserve all entries without clobbering
      await Promise.all(
        [1, 2, 3, 4].map(n =>
          board.serialized('topic-math', 's1', () =>
            board.postEntry({
              topicId: 'topic-math',
              scopeId: 's1',
              kind: 'lemma',
              title: `引理 ${n}`,
              body: `内容 ${n}`,
              authorSessionId: `exp-${n}`,
            }),
          ),
        ),
      )
      const beforeOverflow = board.readBoard('topic-math', 's1')
      expect(beforeOverflow.entries).toHaveLength(4)

      // Overflowing board cap throws BOARD_SIZE_LIMIT and keeps prior entries intact (no silent drop!)
      expect(() =>
        board.postEntry({
          topicId: 'topic-math',
          scopeId: 's1',
          kind: 'finding',
          title: 'Huge entry',
          body: 'X'.repeat(5_000),
          authorSessionId: 'exp-5',
        }),
      ).toThrow(expect.objectContaining({ code: 'BOARD_SIZE_LIMIT' }))
      expect(board.readBoard('topic-math', 's1').entries).toHaveLength(4)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('deduplicates plans, salvages highest-scoring legal partial sketch with P7 banner, and distills cited memory', async () => {
    const { ctx, board, planMemory } = await setup()
    try {
      const m1 = board.postEntry({
        topicId: 'topic-math',
        scopeId: 's-mem',
        kind: 'lemma',
        title: '核心单调引理',
        body: '对于所有正整数 n，序列 f(n) 严格单调递增。',
        authorSessionId: 'exp-1',
      })
      const m2 = board.postEntry({
        topicId: 'topic-math',
        scopeId: 's-mem',
        kind: 'finding',
        title: '边缘注记',
        body: '引用 [M-1] 可推出初值上界。',
        authorSessionId: 'exp-1',
      })
      expect(m1.refKey).toBe('M-1')
      expect(m2.refKey).toBe('M-2')
      expect(m2.citedRefs).toEqual(['M-1'])

      board.writeState('topic-math', 's-mem', '# STATE\n- 当前主线依赖 [M-1] 与 [M-2]\n')

      // Publish 3 plans: 1 illegal (#eval), 1 low-score sketch, 1 high-score sketch (and 1 duplicate).
      const illegal = planMemory.publishPlan({
        topicId: 'topic-math',
        scopeId: 's-mem',
        title: 'Cheating metaprogramming plan',
        strategy: 'Attempt #eval bypass for quick proof',
        candidateLean: '#eval 1 + 1\ntheorem t : True := trivial',
        authorSessionId: 'exp-bad',
      })
      expect(illegal.published).toBe(true)
      expect(illegal.plan?.audit?.verdict).toBe('invalid')

      const lowSketch = planMemory.publishPlan({
        topicId: 'topic-math',
        scopeId: 's-mem',
        title: 'Elementary weak bound sketch',
        strategy: 'Uses [M-1] with 1 closed step and 3 open leaves',
        candidateLean: 'theorem t : True := by sorry',
        credit: { closed: 1, open: 3, hollow: false },
        authorSessionId: 'exp-1',
      })
      expect(lowSketch.published).toBe(true)
      expect(lowSketch.plan?.audit?.score).toBe(0.6)

      const highSketch = planMemory.publishPlan({
        topicId: 'topic-math',
        scopeId: 's-mem',
        title: 'Refined inductive decomposition',
        strategy: 'Combines [M-1] with telescopic cancellation leaving one technical tail',
        candidateLean: 'lemma step1 : 0 = 0 := rfl\ntheorem t : True := by sorry',
        credit: { closed: 3, open: 1, hollow: false },
        authorSessionId: 'exp-2',
      })
      expect(highSketch.published).toBe(true)
      expect(highSketch.plan?.audit?.score).toBe(0.8)

      // Duplicate plan blocked
      const dupPlan = planMemory.publishPlan({
        topicId: 'topic-math',
        scopeId: 's-mem',
        title: 'Refined inductive decomposition variant',
        strategy: 'Combines [M-1] with telescopic cancellation leaving one technical tail',
        authorSessionId: 'exp-3',
      })
      expect(dupPlan.published).toBe(false)

      // Salvage skips illegal plan and selects highSketch (0.8 > 0.6) with P7 non-formal banner
      const salvaged = planMemory.salvageBestSketch('topic-math', 's-mem')
      expect(salvaged).toMatchObject({
        salvaged: true,
        planId: highSketch.plan!.id,
        score: 0.8,
        degraded: true,
        evidenceClass: 'informal_unaudited',
      })
      expect(salvaged.path && existsSync(salvaged.path)).toBe(true)
      const salvageText = readFileSync(salvaged.path!, 'utf8')
      expect(salvageText).toContain('P7 红线')
      expect(salvageText).toContain('lemma step1')

      // Cited memory ranks [M-1] above [M-2] because [M-1] is cited in m2, STATE.md, and two plans!
      const digest = planMemory.distill('topic-math', 's-mem', { writeDigestFile: true })
      expect(digest.containsUnauditedInference).toBe(true)
      expect(digest.facts[0]?.refKey).toBe('M-1')
      expect(digest.facts[0]!.citationCount).toBeGreaterThan(digest.facts[1]!.citationCount)
      expect(digest.digestPath && existsSync(digest.digestPath)).toBe(true)
      expect(readFileSync(digest.digestPath!, 'utf8')).toContain('P7 证据隔离声明')
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
