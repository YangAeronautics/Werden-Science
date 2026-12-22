import type { IntakeFragment, SourceRecord } from '@werden-science/dsh-contracts'
import { describe, expect, it } from 'vitest'
import { previewParts, sessionParts } from '../src/fragments.ts'

const record: SourceRecord = {
  ref: { id: 'dsh-session-window', source: 'dsh', kind: 'session', title: '夜跑与睡眠', revision: 'r1', readable: true },
  locator: 'private/locator',
}
const messages = [
  { role: 'user' as const, text: '第一回合问题' },
  { role: 'assistant' as const, text: '第一回合回答' },
  { role: 'user' as const, text: '第二回合问题' },
  { role: 'assistant' as const, text: '第二回合回答' },
  { role: 'user' as const, text: '第三回合问题' },
  { role: 'assistant' as const, text: '第三回合回答' },
]

function set(partial = false) {
  return sessionParts(record, { messages, ...(partial ? { partial: true } : {}) })
}

describe('turn windows on the provider side', () => {
  it('numbers turns from the visible messages and records whether the head was read', () => {
    const full = set()
    expect(full.turns).toBe(3)
    expect(full.partial).toBeUndefined()
    expect(full.fragments.map(part => part.turnId)).toEqual(['1', '1', '2', '2', '3', '3'])
    expect(set(true).partial).toBe(true)
  })

  it('returns a tail window without claiming a total when the head is missing', () => {
    const tail = previewParts(record, { mode: 'tail', turns: 1 }, set(true))
    expect(tail.fragments.map(part => part.turnId)).toEqual(['3', '3'])
    expect(tail.window).toMatchObject({ mode: 'tail', from: 3, to: 3, partial: true })
    expect(tail.window?.of).toBeUndefined()
    expect(tail.reason).toBeNull()
  })

  it('marks a head window over a truncated session as window relative', () => {
    const head = previewParts(record, { mode: 'head', turns: 2 }, set(true))
    expect(head.fragments.map(part => part.turnId)).toEqual(['1', '1', '2', '2'])
    expect(head).toMatchObject({ degraded: true, reason: 'WINDOW_PARTIAL' })
    const complete = previewParts(record, { mode: 'head', turns: 2 }, set())
    expect(complete.window).toMatchObject({ from: 1, to: 2, of: 3, partial: false })
    expect(complete.reason).toBeNull()
  })

  it('clips a range past the available turns and reports it', () => {
    const range = previewParts(record, { mode: 'range', fromTurn: 2, toTurn: 9 }, set())
    expect(range.fragments.map(part => part.turnId)).toEqual(['2', '2', '3', '3'])
    expect(range.window).toMatchObject({ from: 2, to: 3 })
    expect(range).toMatchObject({ degraded: true, reason: 'WINDOW_CLIPPED' })
  })

  it('keeps cursors bound to their window and leaves a plain read unchanged', () => {
    const plain = previewParts(record, {}, set())
    expect(plain.window).toBeUndefined()
    // An explicit mode=all must behave exactly like the omitted default.
    const explicitAll = previewParts(record, { mode: 'all' }, set())
    expect(explicitAll.window).toBeUndefined()
    expect(explicitAll.fragments.map(part => part.id)).toEqual(plain.fragments.map(part => part.id))
    const twoTurns = Array.from({ length: 40 }, (_, index): IntakeFragment => ({
      id: `q${index}`, sourceId: record.ref.id, revision: 'r1', label: '回合', turnId: String(index < 20 ? 1 : 2), role: 'user', text: `片段 ${index}`,
    }))
    const wide = previewParts(record, { mode: 'range', fromTurn: 1, toTurn: 2 }, { fragments: twoTurns })
    expect(wide.window).toMatchObject({ from: 1, to: 2 })
    expect(wide.next).toBeDefined()
    // A cursor minted for one window must not address another window's rows.
    expect(() => previewParts(record, { mode: 'range', fromTurn: 1, toTurn: 1, cursor: wide.next }, { fragments: twoTurns }))
      .toThrowError(expect.objectContaining({ code: 'INVALID_CURSOR' }))
  })
})
