import { expect, it, vi } from 'vitest'
import { milestoneProgress } from '../src/milestones.ts'

it('only projects the latest scoped dispatch of a running specialist in this topic', async () => {
  const ids = ['lit', 'other', 'idle', 'reassigned', 'closed', 'done']
  const ws = {
    listBindings: () => ids.map(sessionId => ({ sessionId, topicId: sessionId === 'other' ? 'b' : 'a', presetId: 'literature' })),
    listOperations: () => [...ids.map(sessionId => ({kind: 'launch', status: 'completed', payload: {sessionId, objectId: sessionId}})),
      {kind: 'delivery', status: 'completed', payload: { sessionId: 'reassigned' }}],
  }
  const state = vi.fn(async ({sessionId}) => ({ running: sessionId !== 'idle' }))
  const projections = vi.fn(async ({sessionId}) => {
    if (sessionId === 'closed') throw new Error('disposed')
    return {kind: 'sequenced', values: {todos: [{content: '检索', status: 'completed'},
      {content: '核对出处', status: sessionId === 'done' ? 'completed' : 'in_progress'}]}}
  })
  const live = {list: () => ids.map(id => ({id, status: 'running'}))}
  expect(await milestoneProgress(ws as never, {state, projections} as never, live as never, 'a', new Set(ids), new AbortController().signal)).toEqual({
    lit: {sessionId: 'lit', running: true, label: '2/2 · 核对出处'},
    done: {sessionId: 'done', running: true, label: '正在汇总结果'},
  })
  expect(state).toHaveBeenCalledTimes(4)
  expect(projections).toHaveBeenCalledTimes(3)
})

it('keeps milestone progress on a follow-up delivery that references a single topic object in prose', async () => {
  const oid = 'c378e11d-a5a7-426f-b9d2-f5409038e258'
  const ws = {
    listBindings: () => [{ sessionId: 'lit', topicId: 'a', presetId: 'literature' }],
    listOperations: () => [
      { kind: 'launch', status: 'completed', payload: { sessionId: 'lit', objectId: oid } },
      { kind: 'delivery', status: 'completed', payload: { sessionId: 'lit', text: `【同对象续派】写进 objectId ${oid}` } },
    ],
  }
  const host = {
    state: vi.fn(async () => ({ running: true })),
    projections: vi.fn(async () => ({ kind: 'sequenced', values: { todos: [{ content: '判死检索', status: 'in_progress' }] } })),
  }
  const live = { list: () => [{ id: 'lit', status: 'running' }] }
  expect(await milestoneProgress(ws as never, host as never, live as never, 'a', new Set([oid]), new AbortController().signal)).toEqual({
    [oid]: { sessionId: 'lit', running: true, label: '1/1 · 判死检索' },
  })
})
