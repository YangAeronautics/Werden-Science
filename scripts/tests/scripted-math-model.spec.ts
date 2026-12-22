import { describe, expect, it } from 'vitest'
import { mathQuestion, mathReply } from '../scripted-math-model.mjs'

const user = (text: string) => ({ role: 'user', content: [{ type: 'text', text }] })
const toolResult = (toolCallId: string, payload: unknown, isError = false) => ({
  role: 'tool',
  toolCallId,
  isError,
  content: [{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload) }],
})

describe('scripted math multi-agent model wire', () => {
  it('routes supervisor -> werden-math and forbids math tools on supervisor', () => {
    expect(() => mathReply('supervisor', { messages: [user(mathQuestion)], tools: [] })).toThrow(/werden_dispatch_session/)
    expect(() =>
      mathReply('supervisor', {
        messages: [user(mathQuestion)],
        tools: [{ name: 'werden_dispatch_session' }, { name: 'werden_math_referee_submit' }],
      }),
    ).toThrow(/never receive math specialist tools/)

    const dispatch = mathReply('supervisor', {
      messages: [user(mathQuestion)],
      tools: [{ name: 'werden_dispatch_session' }],
    }) as { name: string; arguments: string }
    expect(dispatch.name).toBe('werden_dispatch_session')
    expect(JSON.parse(dispatch.arguments).presetId).toBe('werden-math')

    const waiting = mathReply('supervisor', {
      messages: [
        user(mathQuestion),
        toolResult('math-supervisor-werden_dispatch_session', { status: 'dispatched' }),
      ],
      tools: [{ name: 'werden_dispatch_session' }],
    }) as { text: string }
    expect(waiting.text).toContain('等待')

    const finalReply = mathReply('supervisor', {
      messages: [
        user(mathQuestion),
        toolResult('math-supervisor-werden_dispatch_session', { status: 'dispatched' }),
        user('math-proof-card: topics/math-smoke/math/coord-1/PROOF-CARD.md tier=tier1_static_referee score=0.9'),
      ],
      tools: [{ name: 'werden_dispatch_session' }],
    }) as { text: string }
    expect(finalReply.text).toContain('PROOF-CARD.md')
    expect(finalReply.text).toContain('Tier 1')
  })

  it('enforces physical role isolation and drives coordinator -> 2 explorers + referee -> sibling stop -> P7 proof card', () => {
    const supDispatch = mathReply('supervisor', {
      messages: [user(mathQuestion)],
      tools: [{ name: 'werden_dispatch_session' }],
    }) as { arguments: string }
    const coordTask = JSON.parse(supDispatch.arguments).task as string

    const coordTools = [
      { name: 'werden_domain_dispatch' },
      { name: 'werden_domain_stop' },
      { name: 'werden_math_proof_card_emit' },
      { name: 'werden_report_to_supervisor' },
    ]
    const d1 = mathReply('math', { messages: [user(coordTask)], tools: coordTools }) as { id: string; name: string; arguments: string }
    expect(d1.name).toBe('werden_domain_dispatch')
    expect(JSON.parse(d1.arguments).presetId).toBe('werden-math-explorer')

    const d2 = mathReply('math', {
      messages: [user(coordTask), toolResult(d1.id, { sessionId: 'exp-a' })],
      tools: coordTools,
    }) as { id: string; name: string; arguments: string }
    expect(JSON.parse(d2.arguments).presetId).toBe('werden-math-explorer')

    // Explorer rejects leaked referee tool immediately
    const branchBTask = JSON.parse(d2.arguments).task as string
    expect(() =>
      mathReply('math-explorer', {
        messages: [user(branchBTask)],
        tools: [{ name: 'werden_math_register_direction' }, { name: 'werden_math_referee_submit' }],
      }),
    ).toThrow(/NEVER receive referee verdict tool/)

    // Referee rejects leaked explorer write tools immediately
    const dRef = mathReply('math', {
      messages: [
        user(coordTask),
        toolResult(d1.id, { sessionId: 'exp-a' }),
        toolResult(d2.id, { sessionId: 'exp-b' }),
        user('explorer-branch-a-ready: directionId=dir-a'),
        user('explorer-branch-b-ready: directionId=dir-b ref=M-1'),
      ],
      tools: coordTools,
    }) as { id: string; name: string; arguments: string }
    expect(JSON.parse(dRef.arguments).presetId).toBe('werden-math-referee')
    const refTask = JSON.parse(dRef.arguments).task as string
    expect(() =>
      mathReply('math-referee', {
        messages: [user(refTask)],
        tools: [{ name: 'werden_math_board_read' }, { name: 'werden_math_register_direction' }],
      }),
    ).toThrow(/NEVER hold explorer register_direction/)

    // After referee signals finish=true, coordinator stops losing siblings excluding exp-b and then emits card
    const stopCall = mathReply('math', {
      messages: [
        user(coordTask),
        toolResult(d1.id, { sessionId: 'exp-a' }),
        toolResult(d2.id, { sessionId: 'exp-b' }),
        user('explorer-branch-a-ready: directionId=dir-a'),
        user('explorer-branch-b-ready: directionId=dir-b ref=M-1'),
        toolResult(dRef.id, { sessionId: 'ref-1' }),
        user('referee-finished: winning=dir-b stop=exp-a'),
      ],
      tools: coordTools,
    }) as { id: string; name: string; arguments: string }
    expect(stopCall.name).toBe('werden_domain_stop')
    expect(JSON.parse(stopCall.arguments)).toEqual({ stopAllExceptSessionId: 'exp-b' })

    const cardCall = mathReply('math', {
      messages: [
        user(coordTask),
        toolResult(d1.id, { sessionId: 'exp-a' }),
        toolResult(d2.id, { sessionId: 'exp-b' }),
        user('explorer-branch-a-ready: directionId=dir-a'),
        user('explorer-branch-b-ready: directionId=dir-b ref=M-1'),
        toolResult(dRef.id, { sessionId: 'ref-1' }),
        user('referee-finished: winning=dir-b stop=exp-a'),
        toolResult(stopCall.id, { stopped: ['exp-a'] }),
      ],
      tools: coordTools,
    }) as { id: string; name: string }
    expect(cardCall.name).toBe('werden_math_proof_card_emit')

    // Rejects forged verified=true on Tier 1 proof card
    expect(() =>
      mathReply('math', {
        messages: [
          user(coordTask),
          toolResult(d1.id, { sessionId: 'exp-a' }),
          toolResult(d2.id, { sessionId: 'exp-b' }),
          user('explorer-branch-a-ready: directionId=dir-a'),
          user('explorer-branch-b-ready: directionId=dir-b ref=M-1'),
          toolResult(dRef.id, { sessionId: 'ref-1' }),
          user('referee-finished: winning=dir-b stop=exp-a'),
          toolResult(stopCall.id, { stopped: ['exp-a'] }),
          toolResult(cardCall.id, {
            relativePath: 'topics/math-smoke/math/c/PROOF-CARD.md',
            verified: true,
            degraded: false,
            audit: { tier: 'tier1_static_referee', score: 0.9 },
          }),
        ],
        tools: coordTools,
      }),
    ).toThrow(/never claim verified=true/)
  })
})
