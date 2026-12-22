import { describe, expect, it } from 'vitest'
import { officeActivity, officeAgents, officeMetrics, withSeating } from '../src/client/office-view.tsx'
import type { Member, Run } from '../src/client/team-model.ts'

const member = (id: string, name = id): Member => ({
  id, name, role: '文献', runtime: 'dsh-native', kind: 'custom', revision: 1, skills: [], plugins: [], mcpServers: [],
  tone: 1, systemPrompt: 'p', isModified: false, mode: 'all', model: 'auto',
  permissions: { default: 'allow', mcp: 'ask', write_werden_dir: 'deny', overrides: {} },
})
const run = (patch: Partial<Run>): Run => ({ runId: 'r1', agentId: 'a', sessionId: 's', startedAt: new Date().toISOString(), summary: '', status: 'running', tokensIn: null, tokensOut: null, ...patch })

describe('office projection', () => {
  it('accepts only the shared activity vocabulary', () => {
    expect(officeActivity('literature')).toBe('literature')
    expect(officeActivity('reviewing')).toBe('reviewing')
    expect(officeActivity('running')).toBe('idle')
    expect(officeActivity(undefined)).toBe('idle')
  })

  it('prefers an unfinished run and falls back to the newest history entry', () => {
    const runs = [run({ runId: 'done', status: 'completed', activity: 'literature' }), run({ runId: 'live', status: 'waiting_approval', activity: 'waiting_approval' })]
    expect(officeAgents([member('a')], runs)).toMatchObject([{ id: 'a', activity: 'waiting_approval', runId: 'live', sessionId: 's' }])
    expect(officeAgents([member('a')], [run({ status: 'completed', activity: 'coding' })])).toMatchObject([{ activity: 'coding' }])
    expect(officeAgents([member('a')], [])).toMatchObject([{ activity: 'idle' }])
  })

  it('reports unknown usage as null instead of zero', () => {
    const metrics = officeMetrics([run({ tokensIn: 3, tokensOut: 4 })])
    expect(metrics.todayTokens).toBe(7)
    expect(metrics.activeRuns).toBe(1)
    expect(officeMetrics([run({ tokensIn: 3, tokensOut: null })]).todayTokens).toBeNull()
    // A full page that never reaches back past the window means older buckets are unknown, not zero.
    const truncated = Array.from({ length: 500 }, (_, index) => run({ runId: `r${index}` }))
    expect(officeMetrics(truncated).week.slice(0, 6).every(day => day.count === null)).toBe(true)

    // When runs/list fails, metrics must be null (unknown) instead of false zeros.
    const unavailable = officeMetrics([], new Date(), true)
    expect(unavailable.activeRuns).toBeNull()
    expect(unavailable.todayTokens).toBeNull()
    expect(unavailable.week.every(day => day.count === null)).toBe(true)
  })

  it('seats agents on stable desks and leaves the rest empty', () => {
    const manifest = withSeating(officeAgents([member('a'), member('b')], []))
    expect(manifest.desks[0]?.agentId).toBe('a')
    expect(manifest.desks[1]?.agentId).toBe('b')
    expect(manifest.desks[5]?.agentId).toBeUndefined()
  })
})
