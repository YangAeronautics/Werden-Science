import { describe, expect, it } from 'vitest'
import {
  buildAuditedVerdict,
  classifyLeanError,
  evaluateSketchCredit,
  extractUnusedVariableWarnings,
  LEAN_ERROR_CLASSES,
  scoreSketch,
} from '../src/sketch-scorer.ts'

describe('Protocol v3 sketch scorer, dual filter, by_contra vacuum protection, and P7 redline', () => {
  it('computes exact Protocol v3 scores across all verdict bands', () => {
    expect(scoreSketch('complete', true)).toBe(1.0)
    expect(scoreSketch('complete', false)).toBe(0.9)
    expect(scoreSketch('sorries', false, { closed: 3, open: 1, hollow: false })).toBe(0.8)
    expect(scoreSketch('sorries', false, { closed: 1, open: 1, hollow: false })).toBe(0.7)
    expect(scoreSketch('sorries', false, { closed: 0, open: 2, hollow: false })).toBe(0.5)
    expect(scoreSketch('errors', false)).toBe(0.05)
    expect(scoreSketch('invalid', false)).toBe(0.0)
  })

  it('applies the dual filter for closed steps (baseline triviality + proof consumption)', () => {
    const credit = evaluateSketchCredit({
      steps: [
        { label: 'step1_real', trivialByBaseline: false, consumedByProof: true },
        { label: 'step2_trivial_omega', trivialByBaseline: true, consumedByProof: true },
        { label: 'step3_unused_lemma', trivialByBaseline: false, consumedByProof: false },
        { label: 'step4_real', trivialByBaseline: false, consumedByProof: true },
      ],
      leaves: [
        { label: 'leaf1', hollowByBaseline: false, context: 'normal' },
        { label: 'leaf2', hollowByBaseline: false, context: 'normal' },
      ],
    })
    expect(credit).toEqual({
      closed: 2,
      open: 2,
      hollow: false,
      filteredSteps: 2,
      vacuumProtectedLeaves: 0,
    })
    expect(scoreSketch('sorries', false, credit)).toBe(0.7)
  })

  it('collapses credit to 0.5 on normal hollow leaves, but protects false_leaf/untestable under by_contra', () => {
    // Normal hollow leaf collapses score strictly to 0.5 regardless of closed steps.
    const hollowCredit = evaluateSketchCredit({
      steps: [
        { label: 'h1', trivialByBaseline: false, consumedByProof: true },
        { label: 'h2', trivialByBaseline: false, consumedByProof: true },
        { label: 'h3', trivialByBaseline: false, consumedByProof: true },
      ],
      leaves: [{ label: 'restated_goal', hollowByBaseline: true, context: 'normal' }],
    })
    expect(hollowCredit.hollow).toBe(true)
    expect(scoreSketch('sorries', false, hollowCredit)).toBe(0.5)

    // Under `by_contra`, `False ⊢ Goal` is vacuously hollow by baseline automation, so `false_leaf` / `untestable`
    // MUST NOT falsely zero out genuine closed sub-proof credit!
    const contraCredit = evaluateSketchCredit({
      steps: [
        { label: 'h1', trivialByBaseline: false, consumedByProof: true },
        { label: 'h2', trivialByBaseline: false, consumedByProof: true },
        { label: 'h3', trivialByBaseline: false, consumedByProof: true },
      ],
      leaves: [
        { label: 'contra_false', hollowByBaseline: true, context: 'false_leaf' },
        { label: 'untestable_env', hollowByBaseline: true, context: 'untestable' },
      ],
    })
    expect(contraCredit).toMatchObject({
      closed: 3,
      open: 2,
      hollow: false,
      vacuumProtectedLeaves: 2,
    })
    expect(scoreSketch('sorries', false, contraCredit)).toBe(0.74)
  })

  it('classifies all 11 deterministic Lean error classes, repairability, and unused-variable warnings', () => {
    const samples: Array<[string, (typeof LEAN_ERROR_CLASSES)[number]]> = [
      ['(deterministic) timeout at whnf, maximum heartbeats reached', 'timeout'],
      ['unexpected token `:=`; expected `by`', 'syntax'],
      ['unsolved goals\n⊢ 0 = 1', 'unsolved_goals'],
      ['unknown identifier `Nat.nonexistent`', 'unknown_name'],
      ['No goals to be solved', 'no_goals'],
      ['failed to synthesize\n  Add Foo', 'synth_failed'],
      ['tactic failed, pattern not found', 'rewrite_failed'],
      ['omega could not prove the goal', 'automation_failed'],
      ['Type mismatch\n  expression has type Nat', 'type_mismatch'],
      ['Tactic `apply` failed', 'tactic_misapplied'],
      ['some exotic internal warning', 'other'],
    ]
    for (const [msg, expected] of samples) {
      expect(classifyLeanError(msg), msg).toBe(expected)
    }

    const repairableFew = buildAuditedVerdict({
      tier: 'tier3_lean_kernel',
      verdict: 'errors',
      kernelAccepted: false,
      reason: 'LEAN_ELABORATION_ERRORS',
      errorClasses: ['type_mismatch'],
      errorCount: 2,
    })
    expect(repairableFew.repairable).toBe(true)

    const unrepairableMany = buildAuditedVerdict({
      tier: 'tier3_lean_kernel',
      verdict: 'errors',
      kernelAccepted: false,
      reason: 'LEAN_ELABORATION_ERRORS',
      errorClasses: ['type_mismatch', 'unknown_name'],
      errorCount: 6,
    })
    expect(unrepairableMany.repairable).toBe(false)

    const repairableTimeoutOnly = buildAuditedVerdict({
      tier: 'tier3_lean_kernel',
      verdict: 'errors',
      kernelAccepted: false,
      reason: 'LEAN_ELABORATION_ERRORS',
      errorClasses: ['timeout'],
      errorCount: 5,
    })
    expect(repairableTimeoutOnly.repairable).toBe(true)

    const unused = extractUnusedVariableWarnings(
      "warning: unused variable `h_extra`\nwarning: unused variable `n`\nwarning: unused variable `h_extra`",
    )
    expect(unused).toEqual(['h_extra', 'n'])
  })

  it('enforces the P7 redline so Tier 1 and Tier 2 can NEVER forge verified=true or score=1.0', () => {
    const tier1 = buildAuditedVerdict({
      tier: 'tier1_static_referee',
      verdict: 'complete',
      kernelAccepted: true, // malicious/accidental attempt to claim verified at Tier 1
      reason: null,
    })
    expect(tier1).toMatchObject({
      tier: 'tier1_static_referee',
      evidenceClass: 'informal_unaudited',
      verified: false,
      degraded: true,
      score: 0.9,
      reason: 'LEAN_UNAVAILABLE_STATIC_AND_REFEREE_ONLY',
    })

    const tier2 = buildAuditedVerdict({
      tier: 'tier2_symbolic',
      verdict: 'complete',
      kernelAccepted: true,
      reason: null,
    })
    expect(tier2).toMatchObject({
      tier: 'tier2_symbolic',
      evidenceClass: 'symbolic_checked',
      verified: false,
      degraded: true,
      score: 0.9,
      reason: 'SYMBOLIC_VERIFIED_NO_LEAN_KERNEL',
    })

    const tier3 = buildAuditedVerdict({
      tier: 'tier3_lean_kernel',
      verdict: 'complete',
      kernelAccepted: true,
      reason: null,
    })
    expect(tier3).toMatchObject({
      tier: 'tier3_lean_kernel',
      evidenceClass: 'formal_verified',
      verified: true,
      degraded: false,
      score: 1.0,
      reason: null,
    })
  })
})
