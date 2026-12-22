import { expect, expectTypeOf, it } from 'vitest'
import type { InsightInteraction, InsightToolPolicyEvent, InsightsDiagnosticFile } from '../src/index.ts'

it('publishes structured interaction and diagnostics contracts without a plugin dependency', () => {
  const feedback = { sessionId: 'bound', at: 1, kind: 'feedback-down', turn: 2, tag: 'citation' } satisfies InsightInteraction
  const guard = { sessionId: feedback.sessionId, toolName: 'write', at: 1, code: 'MANAGED_WRITE_DENIED' } satisfies InsightToolPolicyEvent
  expect(guard).not.toHaveProperty('arguments')
  expectTypeOf<InsightsDiagnosticFile['format']>().toEqualTypeOf<'jsonl' | 'markdown'>()
})
