import { describe, expect, it } from 'vitest'
import { scoreSignals, type SignalStep } from '../src/signals.ts'

describe('deterministic capture signals', () => {
  it('identifies repeated argument errors and a failed retry streak, not merely three successful calls', () => {
    const turn: SignalStep[] = [
      {kind:'user', hostSeq:0, text:'不对，以后都用可追溯引文。'},
      {kind:'tool_call',hostSeq:1,toolName:'lookup'},
      {kind:'tool_result',hostSeq:2,toolName:'lookup',status:'error',errorCode:'INVALID_ARGS'},
      {kind:'tool_call',hostSeq:3,toolName:'lookup'},
      {kind:'tool_result',hostSeq:4,toolName:'lookup',status:'error',errorCode:'INVALID_ARGS'},
      {kind:'tool_call',hostSeq:5,toolName:'lookup'},
      {kind:'tool_result',hostSeq:6,toolName:'lookup',status:'degraded',degraded:true},
      {kind:'turn_end',hostSeq:7},
    ]
    const scored = scoreSignals(turn)
    expect(scored.signals.map(s => [s.kind,s.hostSeq])).toEqual([
      ['USER_CORRECTION_CUE',0], ['TOOL_ARG_ERROR_REPEAT',4], ['TOOL_RETRY_LOOP',6], ['TOOL_DEGRADED',6],
    ])
    expect(scored.activityScore).toBeGreaterThan(1)
    expect(scored.frictionScore).toBeGreaterThan(scored.activityScore)
    expect(scoreSignals(turn)).toEqual(scored)
    expect(scoreSignals(turn.filter(s => s.kind === 'tool_call')).signals).toEqual([])
  })

  it('resets thresholds between turns and counts only explicit scientific and workflow evidence', () => {
    const scored = scoreSignals([
      {kind:'turn_start',hostSeq:0},
      {kind:'tool_call',hostSeq:1,toolName:'bash',shellFamily:'bash:python'},
      {kind:'tool_call',hostSeq:2,toolName:'bash',shellFamily:'bash:python'},
      {kind:'turn_end',hostSeq:3},
      {kind:'turn_start',hostSeq:4},
      {kind:'tool_call',hostSeq:5,toolName:'bash',shellFamily:'bash:python'},
      {kind:'tool_call',hostSeq:6,toolName:'bash',shellFamily:'bash:python'},
      {kind:'tool_call',hostSeq:7,toolName:'bash',shellFamily:'bash:python'},
      {kind:'assistant_text',hostSeq:8,citationGap:2},
      {kind:'guard_block',hostSeq:9,errorCode:'NO_WAIT'},
      {kind:'turn_end',hostSeq:10,action:'abort'},
      {kind:'ui_signal',key:'proposal:1',action:'proposal-rejected'},
      {kind:'ui_signal',key:'proposal:2',action:'proposal-accepted'},
      {kind:'ui_signal',key:'proposal:3',action:'model-switch'},
    ])
    expect(scored.signals).toMatchObject([
      {kind:'SHELL_WORKAROUND',hostSeq:7,metadata:{family:'bash:python'}},
      {kind:'CITATION_AUDIT_GAP',hostSeq:8,metadata:{count:2}},
      {kind:'GUARD_BLOCKED',hostSeq:9,metadata:{code:'NO_WAIT'}},
      {kind:'USER_STEER_OR_ABORT',hostSeq:10},
      {kind:'PROPOSAL_REJECTED',key:'proposal:1:PROPOSAL_REJECTED'},
      {kind:'WORKFLOW_SUCCEEDED',key:'proposal:2:WORKFLOW_SUCCEEDED'},
    ])
    expect(scored).toMatchObject({activityScore:4.25,frictionScore:9})
  })
})
