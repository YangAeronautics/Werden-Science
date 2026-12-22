import { expect, expectTypeOf, it } from 'vitest'
import type { TimelineEvent, TimelineLane, TimelineSnapshot, TimelineState } from '../src/index.ts'

it('keeps the event timestamp nullable so a missing host time can never be faked', () => {
  expectTypeOf<TimelineEvent['at']>().toEqualTypeOf<number | null>()
  expectTypeOf<TimelineEvent['seq']>().toEqualTypeOf<number>()
})

it('pins the event kinds and states to the closed unions the panel renders', () => {
  expectTypeOf<TimelineEvent['kind']>().toEqualTypeOf<
    'dispatch' | 'reply' | 'subsession' | 'approval' | 'message' | 'status'
  >()
  expectTypeOf<TimelineState>().toEqualTypeOf<'done' | 'waiting' | 'running' | 'failed'>()
  expectTypeOf<TimelineEvent['state']>().toEqualTypeOf<TimelineState>()
})

it('keeps the untrusted stop reason verbatim and optional', () => {
  expectTypeOf<TimelineEvent['stopReason']>().toEqualTypeOf<string | undefined>()
})

it('exposes degradation as a flag plus the missing field list', () => {
  expectTypeOf<TimelineSnapshot['degraded']>().toEqualTypeOf<boolean>()
  expectTypeOf<TimelineSnapshot['missing']>().toEqualTypeOf<readonly string[]>()
  expectTypeOf<TimelineSnapshot['reason']>().toEqualTypeOf<string | undefined>()
  expectTypeOf<TimelineSnapshot['running']>().toEqualTypeOf<boolean>()
})

it('models a lane as a real child session with its own state', () => {
  expectTypeOf<TimelineLane['sessionId']>().toEqualTypeOf<string>()
  expectTypeOf<TimelineLane['state']>().toEqualTypeOf<TimelineState>()
  expectTypeOf<TimelineLane['presetId']>().toEqualTypeOf<string | undefined>()
  expectTypeOf<TimelineLane['currentTool']>().toEqualTypeOf<string | undefined>()
  expectTypeOf<TimelineLane['calls']>().toEqualTypeOf<TimelineSnapshot['mainCalls']>()
  expectTypeOf<NonNullable<TimelineLane['calls']>[number]>().toEqualTypeOf<{
    readonly name: string; readonly seq?: number; readonly startedAt?: number
  }>()
  expectTypeOf<TimelineEvent['progress']>().toEqualTypeOf<boolean | undefined>()
  expectTypeOf<TimelineSnapshot['lanes']>().toEqualTypeOf<readonly TimelineLane[]>()
  expectTypeOf<TimelineSnapshot['events']>().toEqualTypeOf<readonly TimelineEvent[]>()
})

it('preserves missing timestamps and unknown stop reasons over the JSON boundary without synthesizing a tool', () => {
  const snapshot: TimelineSnapshot = {
    sessionId: 'main', topicId: null, cursor: 11, running: false,
    events: [{ id: 'reply-11', seq: 11, at: null, kind: 'reply', actor: 'child:a', target: 'main',
      state: 'waiting', title: '分身回传', stopReason: 'unrecognized-stop' }],
    lanes: [{ sessionId: 'a', agentName: '文献分身', state: 'waiting', presetId: 'werden-literature' }],
    degraded: true, missing: ['事件时间戳'], reason: '按事件序号排列',
  }
  const received: TimelineSnapshot = JSON.parse(JSON.stringify(snapshot))
  expect(received.events[0]).toMatchObject({ at: null, seq: 11, stopReason: 'unrecognized-stop', state: 'waiting' })
  expect(received.lanes[0]).not.toHaveProperty('currentTool')
  expect(received.missing).toEqual(['事件时间戳'])
})
