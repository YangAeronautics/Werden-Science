import { describe, expect, it } from 'vitest'
import type { TimelineEvent, TimelineLane } from '@werden-science/dsh-contracts'
import {
  TIMELINE_COL_GAP,
  TIMELINE_MAIN_X,
  TIMELINE_MSG_DUR,
  TIMELINE_SPAN,
  cubicAt,
  curvePrefix,
  elapsedMsBetween,
  formatElapsedMs,
  timelineClock,
  headOf,
  iconPop,
  layoutTimeline,
  playheadY,
  tangentCurve,
} from '../src/client/timeline-geometry.ts'

const dispatch = (id: string, seq: number, child: string): TimelineEvent => ({
  id, seq, at: 1_700_000_000_000 + seq * 1000, kind: 'dispatch',
  actor: 'main', target: `child:${child}`, childSessionId: child,
  agentName: '文献情报分身', title: '派给 文献情报分身', state: 'running',
})

const reply = (id: string, seq: number, child: string): TimelineEvent => ({
  id, seq, at: 1_700_000_000_000 + seq * 1000, kind: 'reply',
  actor: `child:${child}`, target: 'main', childSessionId: child,
  agentName: '文献情报分身', title: '文献情报分身 已回复', state: 'done',
})

const lane = (sessionId: string): TimelineLane => ({
  sessionId, agentName: '文献情报分身', parentSessionId: 'main', state: 'done',
})

describe('host event time', () => {
  const start = new Date(2026, 0, 4, 23, 59, 59).getTime()
  const a = { ...dispatch('d', 1, 'a'), at: start }
  const b = { ...reply('r', 2, 'a'), at: start + 74_000 }

  it('uses actual deltas and never substitutes animation time for invalid or missing data', () => {
    expect(elapsedMsBetween(start, start)).toBe(0)
    expect(elapsedMsBetween(a.at, b.at)).toBe(74_000)
    for (const bad of [null, undefined, NaN, Infinity]) {
      expect(elapsedMsBetween(bad, start)).toBeNull()
      expect(elapsedMsBetween(start, bad)).toBeNull()
    }
    expect(elapsedMsBetween(b.at, a.at)).toBeNull()
    expect(formatElapsedMs(0)).toBe('0s')
    expect(formatElapsedMs(74_000)).toBe('1m14s')
    expect(formatElapsedMs(3_660_000)).toBe('1h1m')
    for (const bad of [null, -1, Infinity, NaN]) expect(formatElapsedMs(bad)).toBeNull()
  })

  it('marks compressed playback and local midnight independently of the visual budget', () => {
    const clock = timelineClock([a, b], 3.3)
    expect(clock).toMatchObject({ mode: 'compressed', spanMs: 74_000, missing: 0, crossDay: true })
    expect(clock.reason).toContain('动画速度不代表真实耗时')
    expect(timelineClock([a, { ...b, at: start + 500 }], 3.3))
      .toMatchObject({ mode: 'timestamp', spanMs: 500, crossDay: false })
  })

  it('falls back to sequence without manufacturing a span from a single known time', () => {
    const clock = timelineClock([a, { ...b, at: null }], 3.3)
    expect(clock).toMatchObject({ mode: 'sequence', spanMs: null, missing: 1, crossDay: false })
    expect(clock.reason).toContain('按事件序号降级')
    expect(timelineClock([{ ...a, at: NaN }, { ...b, at: Infinity }]).missing).toBe(2)
    expect(timelineClock([b, a])).toMatchObject({ mode: 'sequence', spanMs: null, missing: 0 })
    expect(timelineClock([b, a]).reason).toContain('时间倒退')
    expect(formatElapsedMs(250)).toBe('250ms')
  })

  it('accounts for folded events and does not time a reply from an earlier dispatch when the last timestamp is missing', () => {
    const groups = [[a, { ...a, id: 'd2' }, { ...a, id: 'd3', at: null }], [b]]
    const layout = layoutTimeline({ events: [a, b], groups, lanes: [lane('a')], cardY: [35, 190], bottom: 322 })
    expect(layout.clock).toMatchObject({ mode: 'sequence', spanMs: null, missing: 1 })
    expect(layout.segs[0]!.elapsedMs).toBeNull()
  })
})

describe('tangentCurve', () => {
  it('leaves and arrives vertically so forks and merges stay tangent', () => {
    const c = tangentCurve(TIMELINE_MAIN_X, TIMELINE_MAIN_X + TIMELINE_COL_GAP, 100, 100 + TIMELINE_SPAN)
    expect(c[0]).toBe(TIMELINE_MAIN_X)
    expect(c[2]).toBe(TIMELINE_MAIN_X)
    expect(c[4]).toBe(TIMELINE_MAIN_X + TIMELINE_COL_GAP)
    expect(c[6]).toBe(TIMELINE_MAIN_X + TIMELINE_COL_GAP)
    // 起点与终点切线都是竖直的
    expect(c[3] - c[1]).toBeGreaterThan(0)
    expect(c[7] - c[5]).toBeGreaterThan(0)
    expect(cubicAt(c, 0)[0]).toBeCloseTo(TIMELINE_MAIN_X, 6)
    expect(cubicAt(c, 1)[0]).toBeCloseTo(TIMELINE_MAIN_X + TIMELINE_COL_GAP, 6)
  })
})

describe('layoutTimeline', () => {
  it('puts one lane per child session and traces arrive then leave', () => {
    const events = [dispatch('d1', 1, 'child-a'), reply('r1', 2, 'child-a')]
    const layout = layoutTimeline({
      events,
      lanes: [lane('child-a')],
      cardY: [100, 400],
      bottom: 900,
    })

    expect(layout.lanes).toHaveLength(1)
    expect(layout.lanes[0]).toMatchObject({ laneId: 'child-a', x: TIMELINE_MAIN_X + TIMELINE_COL_GAP })
    // 图标落在线上（撞击点下方），不压在相交点
    expect(layout.lanes[0]!.iconY).toBe(100 + TIMELINE_SPAN + 48)
    expect(layout.tracks.map(t => t.kind)).toEqual(['arrive', 'leave'])
    expect(layout.segs).toHaveLength(1)
    expect(layout.segs[0]).toMatchObject({ y1: 100 + TIMELINE_SPAN, y2: 400 - TIMELINE_SPAN })
    expect(layout.total).toBeGreaterThan(0)
  })

  it('keeps a lane without any arrive event out of the layout', () => {
    const layout = layoutTimeline({
      events: [reply('r1', 2, 'child-a')],
      lanes: [lane('child-a')],
      cardY: [400],
      bottom: 900,
    })
    expect(layout.lanes).toEqual([])
    expect(layout.segs).toEqual([])
  })
})

describe('headOf', () => {
  const seg = {
    laneId: 'child-a', x: 60, y1: 128, y2: 372, askT: 0, collideT: TIMELINE_MSG_DUR,
    endT: 3, chevY: 148, eventId: 'd1',
  }

  it('holds at the collision point until the point lands, then follows the playhead', () => {
    expect(headOf(seg, 0.2, 900)).toBe(seg.y1)
    const after = headOf(seg, TIMELINE_MSG_DUR + 1, 300)
    expect(after).toBeGreaterThan(seg.y1)
    expect(after).toBeLessThanOrEqual(300)
  })

  it('never runs past the end of its segment', () => {
    expect(headOf(seg, 10, 5000)).toBe(seg.y2)
  })
})

describe('playheadY and iconPop', () => {
  it('interpolates between neighbouring cards', () => {
    const y = playheadY([100, 300], [0, 2], [2, 4], 1)
    expect(y).toBe(200)
  })

  it('pops the icon only once the point has passed it', () => {
    expect(iconPop(200, 150)).toBe(0)
    expect(iconPop(200, 220)).toBe(1)
    expect(iconPop(200, 190)).toBeGreaterThan(0)
    expect(iconPop(200, 190)).toBeLessThan(1)
  })
})

it('ends the trail exactly at the moving dot, including a long cross-lane hop', () => {
  const curve = tangentCurve(26, 162, 25, 53)
  for (const t of [0, 0.12, 0.58, 0.84, 1]) {
    expect(curvePrefix(curve, t).split(' ').slice(-2).map(Number)).toEqual(cubicAt(curve, t))
  }
  expect(playheadY([100], [0], [1.7], 1.7, 232)).toBe(232)
})

it('draws one continuous transfer for child to child messages', () => {
  const layout = layoutTimeline({
    events: [dispatch('open', 1, 'a'), { ...dispatch('forward', 2, 'b'), actor: 'child:a' }, reply('end', 3, 'b')],
    lanes: [lane('a'), lane('b')], cardY: [45, 205, 365], bottom: 497,
  })
  const hop = layout.tracks.filter(track => track.eventId === 'forward')
  expect(hop).toHaveLength(1)
  expect(hop[0]!.curve[1]).toBe(layout.segs[0]!.y2)
  expect(hop[0]!.curve[7]).toBe(layout.segs[1]!.y1)
  expect(layout.cardActors).toEqual(['main', 'child:a', 'child:b'])
})

it('fits the arrow, icon and elapsed time between adjacent short cards', () => {
  const layout = layoutTimeline({ events: [dispatch('d', 1, 'a'), reply('r', 2, 'a')],
    lanes: [lane('a')], cardY: [35, 167], bottom: 299 })
  const seg = layout.segs[0]!
  const icon = layout.lanes[0]!.iconY
  expect(seg.chevY).toBeLessThan(icon - 16)
  expect(seg.capsuleY - 9).toBeGreaterThan(icon + 16)
  expect(seg.capsuleY + 9).toBeLessThan(seg.y2)
})

it('maintains clear vertical clearance between lane icon and duration capsule on standard spans', () => {
  for (const cardY of [[100, 400], [34, 190], [40, 260]] as const) {
    const layout = layoutTimeline({
      events: [dispatch('d', 1, 'a'), reply('r', 2, 'a')],
      lanes: [lane('a')],
      cardY: [...cardY],
      bottom: cardY[1] + 132,
    })
    const seg = layout.segs[0]!
    const iconY = layout.lanes[0]!.iconY
    expect(seg.capsuleY - 8.5).toBeGreaterThanOrEqual(iconY + 16)
    expect(seg.capsuleY - iconY).toBeGreaterThanOrEqual(28)
  }
})

it('keeps the working lane alive through a progress report and ends at the final reply', () => {
  const layout = layoutTimeline({
    events: [dispatch('d', 1, 'a'), { ...reply('progress', 2, 'a'), progress: true, state: 'running' }, reply('r', 3, 'a')],
    lanes: [lane('a')], cardY: [35, 167, 320], bottom: 452,
  })
  expect(layout.segs).toHaveLength(1)
  expect(layout.segs[0]).toMatchObject({ y2: 320 - TIMELINE_SPAN, elapsedMs: 2000 })
  expect(layout.tracks.filter(track => track.progress)).toHaveLength(1)
  expect(layout.tracks.filter(track => track.kind === 'leave')).toHaveLength(2)
})
