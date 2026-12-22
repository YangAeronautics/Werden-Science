import { describe, expect, it } from 'vitest'
import { classifyCanvasTurn } from '../src/canvas-decision.ts'
import { projectTurns } from '../src/turn-projector.ts'

const event = (seq: number, type: string, data: Record<string, unknown>) => ({ event: { seq, type, data } })

describe('canvas turn decision', () => {
  it('leaves the canvas untouched when a turn only talks or runs unrelated tools', () => {
    expect(classifyCanvasTurn([])).toEqual({ level: 0, mode: 'none', actions: [], rationale: '本轮不触及画布' })
    expect(classifyCanvasTurn([
      { name: 'werden_paper_read', output: { done: true } },
      { name: 'shell', input: { command: 'ls' } },
    ])).toMatchObject({ level: 0, mode: 'none', actions: [] })
  })

  it('marks a turn that only read canvas entities as focus, never as a change', () => {
    const intent = classifyCanvasTurn([
      { name: 'werden_question_graph', input: { topicId: 't1' } },
      { name: 'werden_object_inspect', input: { objectId: 'obj-1' } },
      { name: 'werden_object_list', input: {} },
    ])
    expect(intent).toMatchObject({
      level: 1,
      mode: 'focus',
      actions: [
        { kind: 'focus', id: 'question-graph', tool: 'werden_question_graph' },
        { kind: 'focus', id: 'obj-1', tool: 'werden_object_inspect' },
        { kind: 'focus', id: 'objects', tool: 'werden_object_list' },
      ],
    })
  })

  it('counts a proposal only when a tool really returned a proposal id, and grades it by kind', () => {
    expect(classifyCanvasTurn([
      { name: 'werden_question_propose', input: { kind: 'create_question', level: 'L4' }, output: { summary: '没有编号' } },
    ])).toMatchObject({ level: 0, mode: 'none' })

    const intent = classifyCanvasTurn([
      { name: 'werden_question_propose', input: { kind: 'attach_object', level: 'L3' }, output: { proposalId: 'p-1', status: 'pending', summary: '挂载实验' } },
      { name: 'werden_object_create', input: { kind: 'idea', title: '构想' }, output: { proposalId: 'p-2', status: 'pending' } },
      { name: 'werden_question_propose', input: { kind: 'create_question', level: 'L5' }, output: { proposalId: 'p-3', status: 'pending' } },
    ])
    expect(intent.level).toBe(5)
    expect(intent.mode).toBe('ghost')
    expect(intent.actions).toEqual([
      { kind: 'proposal', id: 'p-1', tool: 'werden_question_propose', proposalKind: 'attach_object', level: 3, summary: '挂载实验' },
      { kind: 'proposal', id: 'p-2', tool: 'werden_object_create', proposalKind: 'create_object', level: 4 },
      { kind: 'proposal', id: 'p-3', tool: 'werden_question_propose', proposalKind: 'create_question', level: 5 },
    ])
    expect(intent.rationale).toBe('本轮提出 3 项画布变更，待确认')
  })

  it('ignores failed or denied proposal calls', () => {
    expect(classifyCanvasTurn([
      { name: 'werden_question_propose', isError: true, input: { kind: 'create_question' }, output: { proposalId: 'p-1' } },
      { name: 'werden_object_create', status: 'denied', input: { kind: 'idea' }, output: { proposalId: 'p-2' } },
    ])).toMatchObject({ level: 0, mode: 'none' })
  })

  it('attaches the intent to the projected assistant turn', () => {
    const ghost = projectTurns([
      event(1, 'tool/call', { callId: 'c1', name: 'werden_question_propose', arguments: JSON.stringify({ kind: 'create_question', level: 'L4', summary: 's', rationale: 'r' }) }),
      event(2, 'tool/result', { callId: 'c1', output: { proposalId: 'p-1', status: 'pending', summary: '新建 Q2' } }),
      event(3, 'turn/end', {}),
    ], 't1')
    expect(ghost[0]?.canvasIntent).toMatchObject({
      level: 4,
      mode: 'ghost',
      actions: [{ kind: 'proposal', id: 'p-1', proposalKind: 'create_question', level: 4, summary: '新建 Q2' }],
    })

    const quiet = projectTurns([
      event(1, 'assistant/message', { content: [{ type: 'text', text: '这只是解释。' }] }),
      event(2, 'turn/end', {}),
    ], 't1')
    expect(quiet[0]?.canvasIntent).toBeUndefined()
  })
})
