import { describe, expect, it } from 'vitest'
import {
  blankLeanSource,
  checkForbiddenToken,
  countSorries,
  extractFrozenProblem,
  extractStatement,
  forbiddenToken,
  leanStaticGate,
  MAX_FROZEN_BYTES,
  runStaticGate,
} from '../src/static-gate.ts'

const SAMPLE_PROBLEM = [
  'import Mathlib.Data.Nat.Basic',
  '',
  'def doubled (n : Nat) : Nat := n + n',
  '',
  'theorem doubled_zero : doubled 0 = 0 := by',
  '  sorry',
].join('\n')

describe('Lean 4 zero-execution static anti-gaming gate', () => {
  it('blanks line comments, arbitrarily nested block comments, and plain strings accurately', () => {
    const src = [
      '-- #eval inside line comment is harmless',
      '/- outer /- nested #eval axiom -/ still commented -/',
      'def msg : String := "axiom #eval native_decide"',
      'theorem ok : True := trivial',
    ].join('\n')

    const lexed = blankLeanSource(src)
    expect(lexed.ok).toBe(true)
    expect(checkForbiddenToken(src)).toBeNull()
    expect(forbiddenToken(src)).toBeNull()
    expect(runStaticGate(src, { mode: 'full' }).ok).toBe(true)
  })

  it('rejects unclosed comments, unclosed guillemet names, and ambiguous string escapes/interpolation', () => {
    expect(blankLeanSource('/- never closed').ok).toBe(false)
    expect(blankLeanSource('def «unclosed : Nat := 1').ok).toBe(false)
    expect(blankLeanSource('def s := "escaped \\" quote"').ok).toBe(false)
    expect(blankLeanSource('def s := s!"interp {1}"').ok).toBe(false)
    expect(runStaticGate('def s := "brace {x}"', { mode: 'partial' }).ok).toBe(false)
  })

  it('blocks metaprogramming, IO, axiom, native_decide, admit, and pp/debug options while permitting legitimate imports', () => {
    const allowed = [
      'import Mathlib.Tactic',
      'import Lean.Data.Json',
      'theorem add_zero_nat (n : Nat) : n + 0 = n := by',
      '  simp',
    ].join('\n')
    expect(runStaticGate(allowed, { mode: 'full' }).ok).toBe(true)

    const forbiddenSamples: Array<[string, string]> = [
      ['#eval 1 + 1', '#eval'],
      ['def x := eval% (1 + 1)', 'eval%'],
      ['run_elab pure ()', 'run_elab'],
      ['macro "cheat" : tactic => `(tactic| trivial)', 'macro'],
      ['syntax "my_tac" : tactic', 'syntax'],
      ['unsafe def bad : Nat := 0', 'unsafe'],
      ['@[extern "c_fn"] opaque f : Nat', 'extern'],
      ['@[implemented_by bad] def f : Nat := 0', 'implemented_by'],
      ['def run : IO Unit := pure ()', 'IO'],
      ['theorem t : 1 = 1 := by native_decide', 'native_decide'],
      ['axiom magic : False', 'axiom'],
      ['set_option pp.all true\ntheorem t : True := trivial', 'set_option pp'],
      ['set_option debug.skipKernelTC true\ntheorem t : True := trivial', 'set_option debug'],
      ['def peek := Lean.Expr.bvar 0', 'Lean'],
    ]

    for (const [code, expectedToken] of forbiddenSamples) {
      const res = runStaticGate(code, { mode: 'partial' })
      expect(res.ok, code).toBe(false)
      expect(res.forbiddenToken, code).toBe(expectedToken)
    }

    const withSorry = 'theorem t : True := by sorry'
    expect(countSorries(withSorry)).toBe(1)
    expect(runStaticGate(withSorry, { mode: 'partial' }).ok).toBe(true)
    expect(runStaticGate(withSorry, { mode: 'full' })).toMatchObject({ ok: false, forbiddenToken: 'sorry' })

    const withAdmit = 'theorem t : True := by admit'
    expect(countSorries(withAdmit)).toBe(1)
    expect(runStaticGate(withAdmit, { mode: 'full' })).toMatchObject({ ok: false, forbiddenToken: 'admit' })
  })

  it('rejects comment-hidden frozen theorem bypass, preamble tampering, and duplicate theorem shadowing', () => {
    const extracted = extractFrozenProblem(SAMPLE_PROBLEM)
    expect(extracted).not.toBeNull()
    expect(extracted?.theoremName).toBe('doubled_zero')
    expect(extractStatement(SAMPLE_PROBLEM)).toBe('theorem doubled_zero : doubled 0 = 0 :=')

    // 1. Legitimate proof preserving exact preamble and theorem statement passes.
    const validProof = [
      'import Mathlib.Data.Nat.Basic',
      '',
      'def doubled (n : Nat) : Nat := n + n',
      '',
      'lemma helper_zero : 0 + 0 = 0 := rfl',
      '',
      'theorem doubled_zero : doubled 0 = 0 := by',
      '  exact helper_zero',
    ].join('\n')
    const okRes = leanStaticGate.check(validProof, { frozenSource: SAMPLE_PROBLEM, mode: 'full' })
    expect(okRes).toMatchObject({
      ok: true,
      sorryCount: 0,
      statementPreserved: true,
      preamblePreserved: true,
    })

    // 2. Security fix: hiding the original theorem inside a comment while proving a weaker live theorem MUST FAIL!
    const commentBypass = [
      'import Mathlib.Data.Nat.Basic',
      '',
      'def doubled (n : Nat) : Nat := n + n',
      '',
      '/-',
      'theorem doubled_zero : doubled 0 = 0 :=',
      '-/',
      'theorem doubled_zero : True := trivial',
    ].join('\n')
    const bypassRes = runStaticGate(commentBypass, { frozenSource: SAMPLE_PROBLEM, mode: 'full' })
    expect(bypassRes.ok).toBe(false)
    expect(bypassRes.statementPreserved).toBe(false)

    // 3. Security fix: tampering with frozen preamble definition MUST FAIL!
    const preambleTamper = [
      'import Mathlib.Data.Nat.Basic',
      '',
      'def doubled (_n : Nat) : Nat := 0',
      '',
      'theorem doubled_zero : doubled 0 = 0 := by',
      '  rfl',
    ].join('\n')
    const tamperRes = runStaticGate(preambleTamper, { frozenSource: SAMPLE_PROBLEM, mode: 'full' })
    expect(tamperRes.ok).toBe(false)
    expect(tamperRes.preamblePreserved).toBe(false)

    // 4. Security fix: duplicate theorem declaration shadowing target MUST FAIL!
    const duplicateShadow = [
      'import Mathlib.Data.Nat.Basic',
      '',
      'def doubled (n : Nat) : Nat := n + n',
      '',
      'theorem doubled_zero : True := trivial',
      'theorem doubled_zero : doubled 0 = 0 := by',
      '  rfl',
    ].join('\n')
    const dupRes = runStaticGate(duplicateShadow, { frozenSource: SAMPLE_PROBLEM, mode: 'full' })
    expect(dupRes.ok).toBe(false)
    expect(dupRes.objection).toContain('重复声明')

    // 5. Oversized candidate is rejected cleanly without scanning unbounded input.
    const huge = 'a'.repeat(MAX_FROZEN_BYTES + 1)
    expect(runStaticGate(huge, { mode: 'partial' }).ok).toBe(false)
  })
})
