import { expect, it } from 'vitest'
import { messageIdFor, recordHolds, reportOpId, requestIdOf, TASK_CHAR_LIMIT, taskCard, werdenMessage } from '../src/delivery.ts'

it('builds one task card, one report id, and one werden message per request', () => {
  const task = '测'.repeat(TASK_CHAR_LIMIT + 1)
  const card = JSON.parse(taskCard({ sessionId: 'child', objectAddress: 'werden:survey/object', objectId: 'object', title: '文献分身', task, opId: 'launch-1' }))
  expect(card).toMatchObject({ kind: 'task', sessionId: 'child', objectAddress: 'werden:survey/object', objectId: 'object', title: '文献分身', taskChars: task.length, taskRead: 'launch-1' })
  expect(card.task).toHaveLength(TASK_CHAR_LIMIT)
  expect(taskCard({ sessionId: 'child', title: '文献分身', task: '短任务', opId: 'launch-2' })).not.toContain('taskRead')

  const report = { status: 'completed' as const, summary: '完成', artifacts: ['a'] }
  expect(reportOpId('child', { status: 'progress', summary: '还在读', artifacts: [] })).toBeUndefined()
  expect(reportOpId('child', report)).toBe(reportOpId('child', report))
  expect(reportOpId('child', { ...report, question: '哪一年？' })).toMatch(/^attention:child:/)
  expect(reportOpId('child', report)).not.toBe(reportOpId('child', { ...report, question: '哪一年？' }))

  const message = werdenMessage({ requestId: 'launch-1', form: 'task', text: card.task })
  expect(message.id).toBe(messageIdFor('launch-1'))
  expect(message.source).toMatchObject({ kind: 'werden', form: 'task' })
  expect(recordHolds({ type: 'user/message', data: message }, 'launch-1')).toBe(true)
  expect(recordHolds({ event: { type: 'user/message', data: { source: { kind: 'user', rpcId: 'old' } } } }, 'old')).toBe(true)
  expect(requestIdOf({ type: 'user/message', data: { id: messageIdFor('note-1'), source: { kind: 'werden', form: 'instruction' } } })).toBe('note-1')
  expect(recordHolds({ type: 'assistant/message', data: { id: messageIdFor('launch-1') } }, 'launch-1')).toBe(false)
  expect(werdenMessage({ requestId: 'accepted:child', form: 'notice', summary: '分身已接收任务', text: '{}' }).source).toMatchObject({ kind: 'werden', form: 'notice', summary: '分身已接收任务' })
})
