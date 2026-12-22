import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { INTAKE_PRESET, type WerdenAgentSpec } from '@werden-science/dsh-contracts'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { Facts, type WorkspaceEvent } from '../src/facts.ts'
import * as workspace from '../src/index.ts'

let root: string
let facts: Facts
let agents: Facts['agents']
let events: WorkspaceEvent[]
const markdown = (id: string) => join(workspace.resolveSciencePath(root, 'agentsRoot'), `${id}.md`)
const code = (value: string) => expect.objectContaining({ code: value })
const spec = (id: string, parentAgentId: string | null = null): WerdenAgentSpec => ({
  id, name: id, role: 'Reviewer', kind: 'custom', runtime: 'dsh-native', mode: 'all', hierarchy: { parentAgentId },
  model: 'auto', tone: 2, skills: [], plugins: [], mcpServers: [], systemPrompt: 'Check evidence.',
  permissions: { default: 'restrict', write_werden_dir: 'deny', mcp: 'deny', overrides: {} },
})

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'werden-agent-history-'))
  // Let the service initialize its own workspace identity before opening the store directly.
  const ctx = new Context()
  try { await ctx.plugin(workspace, { dataRoot: root }).await() } finally { await ctx.fiber.dispose() }
  expect(ctx.get('werdenWorkspace')).toBeUndefined()
  events = []
  facts = new Facts(workspace.resolveSciencePath(root, 'database'), event => events.push(event))
  agents = facts.agents
})
afterEach(() => {
  try { facts.close() } finally { rmSync(root, { recursive: true, force: true }) }
})

it('installs one revision per member in input order and publishes only after outer commit', () => {
  const entry = { ...spec('entry'), hierarchy: { parentAgentId: null, delegatableAgentIds: ['child', 'off'], disabledDelegatableAgentIds: ['off'] } }
  const rows = facts.transaction(() => {
    const installed = agents.installMany([entry, spec('child', entry.id), spec('off', entry.id)])
    expect(events).toEqual([])
    expect(existsSync(markdown(entry.id))).toBe(false)
    return installed
  })
  expect(rows.map(row => [row.id, row.revision])).toEqual([['entry', 1], ['child', 1], ['off', 1]])
  expect(rows[1]).toMatchObject({ mode: 'subagent', visibility: 'roster-only' })
  expect(agents.permitsChild(rows[0]!, rows[1]!)).toBe(true)
  expect(agents.permitsChild(rows[0]!, rows[2]!)).toBe(false)
  expect(events.map(event => [event.type, event.payload.id])).toEqual(rows.map(row => ['agent-revised', row.id]))
  for (const row of rows) {
    expect(agents.revisions(row.id)).toEqual([row])
    expect(readFileSync(markdown(row.id), 'utf8')).toBe(agents.exportMarkdown(row.id))
  }
})

it('undoes earlier inserts, event rows, notifications and projections on a late conflict or unresolved delegate', () => {
  const original = agents.save(spec('taken'), 0)
  const prior = [...events]
  const cursor = facts.latestEventSeq()
  const entry = spec('entry'), child = spec('child', entry.id)
  facts.transaction(() => {
    expect(() => agents.installMany([entry, child, spec('taken', entry.id)])).toThrow(code('VERSION_CONFLICT'))
    expect(() => agents.installMany([entry, child, child])).toThrow(code('VERSION_CONFLICT'))
    expect(() => agents.installMany([{ ...entry, hierarchy: { delegatableAgentIds: ['taken'] } }, child])).toThrow(code('INVALID_HIERARCHY'))
    expect(agents.get(entry.id)).toBeUndefined()
    expect(agents.get(child.id)).toBeUndefined()
  })
  expect(events).toEqual(prior)
  expect(facts.eventsSince(cursor)).toEqual([])
  expect(existsSync(markdown(entry.id))).toBe(false)
  expect(existsSync(markdown(child.id))).toBe(false)
  expect(agents.get('taken')).toEqual(original)
  const archived = agents.archive('taken', 1)
  expect(() => agents.installMany([spec('taken')])).toThrow(code('VERSION_CONFLICT'))
  expect(agents.get('taken')).toEqual(archived)
})

it('rejects hidden, builtin, privileged and external imports and non-package placements', () => {
  const entry = spec('entry')
  const unsafe: WerdenAgentSpec[] = [agents.get(INTAKE_PRESET)!, agents.get('werden-math')!, spec('werden-math'),
    { ...entry, baseBuiltinId: INTAKE_PRESET }, { ...entry, baseBuiltinId: 'werden-supervisor' },
    { ...entry, kind: 'external' }, { ...entry, runtime: 'codex' }, { ...entry, runtimeConfig: { isolation: 'isolated-dir' } }]
  for (const row of unsafe) expect(() => agents.installMany([row])).toThrow(code('INVALID_AGENT_SPEC'))
  expect(() => agents.installMany([])).toThrow(code('INVALID_AGENT_SPEC'))
  expect(() => agents.installMany([{ ...entry, visibility: 'roster-only' }])).toThrow(code('INVALID_HIERARCHY'))
  expect(() => agents.installMany([spec('entry', 'werden-math')])).toThrow(code('INVALID_HIERARCHY'))
  expect(() => agents.installMany([entry, spec('other')])).toThrow(code('INVALID_HIERARCHY'))
  expect(() => agents.installMany([entry, spec('child', 'entry'), spec('nested', 'child')])).toThrow(code('INVALID_HIERARCHY'))
  expect(() => agents.revisions(INTAKE_PRESET)).toThrow(code('AGENT_NOT_FOUND'))
  expect(() => agents.restore(INTAKE_PRESET, 1)).toThrow(code('AGENT_NOT_FOUND'))
  expect(() => agents.rollback(INTAKE_PRESET, 1, 1)).toThrow(code('AGENT_NOT_FOUND'))
  expect(events).toEqual([])
})

it('appends rollback and restore without changing previous pins, even on workspace restart', async () => {
  const first = agents.save(spec('entry'), 0)
  const second = agents.save({ ...first, systemPrompt: 'Revised.' }, 1)
  facts.upsertTopic({ id: 't', slug: 'topic', title: 'Study', phase: 'ideating', updatedAt: 0 }, 0)
  const pin = facts.bindSession({ sessionId: 'pinned', title: 'Study', topicId: 't', presetId: first.id })
  expect(pin.agentRevision).toBe(2)
  expect(() => agents.rollback(first.id, 1, 1)).toThrow(code('VERSION_CONFLICT'))
  for (const n of [0, 1.5, 2, 3]) expect(() => agents.rollback(first.id, 2, n)).toThrow(code('INVALID_REVISION'))
  const rolled = agents.rollback(first.id, 2, 1)
  expect(rolled).toEqual({ ...first, revision: 3, updatedAt: expect.any(String) })
  expect(readFileSync(markdown(first.id), 'utf8')).toBe(agents.exportMarkdown(first.id, 3))
  const archived = agents.archive(first.id, 3)
  expect(() => agents.rollback(first.id, 4, 1)).toThrow(code('PRESET_ARCHIVED'))
  expect(() => agents.restore(first.id, 3)).toThrow(code('VERSION_CONFLICT'))
  expect(existsSync(markdown(first.id))).toBe(false)
  const restored = agents.restore(first.id, 4)
  expect(restored).toEqual({ ...rolled, revision: 5, updatedAt: expect.any(String) })
  expect(readFileSync(markdown(first.id), 'utf8')).toBe(agents.exportMarkdown(first.id, 5))
  expect(() => agents.restore(first.id, 5)).toThrow(code('PRESET_NOT_ARCHIVED'))
  for (const n of [1, 4]) expect(() => agents.rollback(first.id, 5, n)).toThrow(code('PRESET_ARCHIVED'))
  expect(agents.revisions(first.id)).toEqual([restored, archived, rolled, second, first])
  expect(events.filter(e => e.type === 'agent-revised').map(e => e.payload.revision)).toEqual([1, 2, 3, 4, 5])
  facts.close()
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    expect(ws.getBinding(pin.sessionId)).toEqual(pin)
    expect(ws.agents.get(first.id, pin.agentRevision)).toEqual(second)
    expect(ws.agents.get(first.id)).toEqual(restored)
  } finally { await ctx.fiber.dispose() }
  expect(ctx.get('werdenWorkspace')).toBeUndefined()
})

it('validates historical placement against current parents and active children', () => {
  const parent = agents.save(spec('parent'), 0)
  const child = agents.save(spec('child', parent.id), 0)
  agents.archive(child.id, 1)
  agents.archive(parent.id, 1)
  expect(() => agents.restore(child.id, 2)).toThrow(code('INVALID_HIERARCHY'))
  expect(agents.get(child.id)?.archived).toBe(true)
  agents.restore(parent.id, 2)
  agents.restore(child.id, 2)
  agents.save(spec(child.id), 3)
  agents.archive(parent.id, 3)
  expect(() => agents.rollback(child.id, 4, 3)).toThrow(code('INVALID_HIERARCHY'))
  agents.restore(parent.id, 4)
  agents.save(spec('new-child', child.id), 0)
  expect(() => agents.rollback(child.id, 4, 3)).toThrow(code('INVALID_HIERARCHY'))
  expect(agents.get(child.id)?.revision).toBe(4)
})

it('does not cross review, import or origin boundaries, even when endpoints match', () => {
  const provenance = { source: 'community', sourceRepo: 'example', sourceCommit: 'v1', sourcePath: 'entry',
    license: 'MIT', converter: 'v1', importedAt: '2026-01-01', dependencies: [], permissionsMapped: false }
  const first = agents.save(spec('entry'), 0)
  const imported = agents.save({ ...first, provenance }, 1)
  const reviewed = agents.save({ ...imported, provenance: { ...provenance, permissionsMapped: true } }, 2)
  expect(() => agents.rollback(first.id, 3, 2)).toThrow(code('REVIEW_REQUIRED'))
  agents.save({ ...reviewed, provenance: { ...reviewed.provenance!, sourceCommit: 'v2' } }, 3)
  expect(() => agents.rollback(first.id, 4, 3)).toThrow(code('REVIEW_REQUIRED'))
  agents.save(first, 4)
  expect(() => agents.rollback(first.id, 5, 1)).toThrow(code('REVIEW_REQUIRED'))
  expect(agents.get(first.id)?.revision).toBe(5)
})

it('prevents rollback from widening tool, runtime, dependency and delegation authority', () => {
  const entry = spec('entry')
  const elevated: Partial<WerdenAgentSpec>[] = [
    { permissions: { ...entry.permissions, default: 'allow' } }, { permissions: { ...entry.permissions, mcp: 'ask' } },
    { permissions: { ...entry.permissions, overrides: { write: 'allow' } } }, { runtime: 'claude-code' },
    { plugins: ['domain'] }, { skills: ['skill'] }, { mcpServers: ['server'] }, { baseBuiltinId: 'werden-supervisor' },
    { hierarchy: { delegatableAgentIds: ['another'] } },
  ]
  for (const [i, change] of elevated.entries()) {
    const base = spec(`entry-${i}`)
    agents.save({ ...base, ...change }, 0)
    const current = agents.save(base, 1)
    expect(() => agents.rollback(base.id, 2, 1)).toThrow(code('REVIEW_REQUIRED'))
    expect(agents.get(base.id)).toEqual(current)
  }
  agents.save(entry, 0)
  agents.save({ ...entry, permissions: { ...entry.permissions, overrides: { write: 'deny' } } }, 1)
  expect(() => agents.rollback(entry.id, 2, 1)).toThrow(code('REVIEW_REQUIRED'))
  expect(agents.save(entry, 2).revision).toBe(3)
  expect(agents.rollback(entry.id, 3, 2).permissions.overrides).toEqual({ write: 'deny' })
})
