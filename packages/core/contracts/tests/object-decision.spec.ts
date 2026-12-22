import { describe, expect, it } from 'vitest'
import { decisionProvenance, type ObjectAskActionHint, type ObjectDecisionRecord } from '../src/index.ts'

const stamp = { topicId: 'topic', sessionId: 'session', agentId: 'werden-ideation', turnSeq: 1, createdAt: 24 }
const row: ObjectDecisionRecord = {
  topicId: stamp.topicId, sessionId: stamp.sessionId, presetId: stamp.agentId, displaySessionId: stamp.sessionId,
  id: 'decision', expectedRevision: 0, action: 'idea-winner', toolName: 'werden_idea_commit_winners',
  agentRevision: 1, headRevision: 1, authorization: 'workspace-write', objectId: 'object', version: 0,
  status: 'applying', origin: 'tool', toolCall: { id: 'a', rootCallId: 'a', turnSeq: 1, seq: 2, approvalId: 'grant' },
  decision: 'accept', decidedBy: 'owner', decidedAt: 27, createdAt: 25, expiresAt: 30, digest: 'a'.repeat(64),
  summary: 'candidate', payload: { provenance: stamp },
}

describe('researcher decision evidence', () => {
  it('returns the original tool provenance, never the time of approval', () => {
    expect(decisionProvenance(row, row.action, row.toolName)).toEqual(stamp)
  })
  it.each([
    { status: 'accepted' }, { decision: 'decline' }, { decidedBy: undefined }, { origin: 'report-editor' },
    { action: 'survey-gap' }, { toolName: 'other' }, { agentRevision: 1, presetId: 'other' }, { sessionId: 'other' },
    { topicId: 'other' }, { decidedAt: 30 }, { decidedAt: 23 }, { toolCall: undefined },
    { payload: { provenance: { ...stamp, turnSeq: 2 } } }, { payload: { provenance: { ...stamp, confirmedByUser: true } } },
  ])('rejects inconsistent provenance %j', patch => {
    expect(() => decisionProvenance({ ...row, ...patch } as ObjectDecisionRecord, row.action, row.toolName)).toThrow()
  })
  it('exposes right-rail composer action hints for Survey, Idea, and Experiment flows', () => {
    const hints: readonly ObjectAskActionHint[] = [
      'diverge_candidates', 'import_run', 'abort_run', 'diagnose_run', 'derive_artifact', 'cite_claim',
    ]
    expect(hints).toHaveLength(6)
  })
})
