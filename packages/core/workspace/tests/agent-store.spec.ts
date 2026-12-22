import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { INTAKE_PRESET } from '@werden-science/dsh-contracts'
import { afterEach, beforeEach, expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

let root: string
let ctx: Context
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'werden-agent-revisions-'))
  ctx = new Context()
})
afterEach(async () => {
  try { await ctx.fiber.dispose() } finally { rmSync(root, { recursive: true, force: true }) }
})
async function open() {
  await ctx.plugin(workspace, { dataRoot: root }).await()
  return ctx.werdenWorkspace
}
const conflict = expect.objectContaining({ code: 'VERSION_CONFLICT' })

it('tracks the Cordis root lifetime rather than a child fiber or a named root service', async () => {
  const ws = await open()
  expect(ws.rootActive).toBe(true)
  // Cordis restarts the root on dispose, so observe the unload window, not the next epoch.
  const duringUnload: boolean[] = []
  ctx.effect(() => () => { duringUnload.push(ws.rootActive) })
  await ctx.fiber.dispose()
  expect(duringUnload).toEqual([false])
  expect(ctx.get('werdenWorkspace')).toBeUndefined()
})

it('pins intake independently of the public team and rejects edits, exports and descendants', async () => {
  const { agents } = await open()
  const pin = agents.get(INTAKE_PRESET)!
  expect(pin).toMatchObject({ kind: 'builtin', mode: 'primary', runtime: 'dsh-native', skills: [], plugins: [], mcpServers: [], permissions: { default: 'deny', mcp: 'deny' } })
  expect(agents.getHierarchy(INTAKE_PRESET)).toEqual({ depth: 1, visibility: 'roster-only', parentAgentId: null })
  expect(agents.list(true).map(row => row.id)).not.toContain(INTAKE_PRESET)
  expect(() => agents.clone(INTAKE_PRESET, 'copy', 'copy')).toThrow()
  expect(() => agents.exportMarkdown(INTAKE_PRESET)).toThrow()
  expect(() => agents.save({ ...pin, name: 'copy' }, pin.revision)).toThrow()
  expect(() => agents.save({ ...pin, id: 'copy', kind: 'custom' }, 0)).toThrow()
  expect(() => agents.save({ ...agents.get('werden-literature')!, id: 'child', kind: 'custom', hierarchy: { parentAgentId: INTAKE_PRESET } }, 0)).toThrow()
  expect(agents.get(INTAKE_PRESET)).toEqual(pin)
})

it('publishes builtin overrides, rejects stale writers and resets without erasing history', async () => {
  const ws = await open(), agents = ws.agents
  const base = agents.get('werden-literature')!
  const path = join(ws.pathFor('agentsRoot'), `${base.id}.md`)
  expect(base).toMatchObject({ revision: 1, archived: false, isModified: false })
  expect(existsSync(path)).toBe(false)
  const revised = agents.save({ ...base, systemPrompt: '核对原文位置。\n保留证据缺口。' }, base.revision)
  expect(revised).toMatchObject({ id: base.id, revision: 2, isModified: true, updatedAt: expect.any(String) })
  expect(agents.list().filter(row => row.id === base.id)).toEqual([revised])
  const markdown = readFileSync(path, 'utf8')
  expect(markdown).toContain(revised.systemPrompt)
  expect(agents.exportMarkdown(base.id)).toBe(markdown)
  expect(() => agents.save(base, base.revision)).toThrow(conflict)
  expect(() => agents.resetBuiltin(base.id, base.revision)).toThrow(conflict)
  expect(() => agents.archive(base.id, revised.revision)).toThrow(expect.objectContaining({ code: 'BUILTIN_AGENT' }))
  expect(readFileSync(path, 'utf8')).toBe(markdown)
  const reset = agents.resetBuiltin(base.id, revised.revision)
  expect(reset).toEqual({ ...base, revision: 3, updatedAt: reset.updatedAt })
  expect(existsSync(path)).toBe(false)
  expect(agents.get(base.id, revised.revision)).toEqual(revised)
  expect(agents.exportMarkdown(base.id, revised.revision)).toBe(markdown)
})

it('validates candidate and child ancestry, and guards archive through both mutation paths', async () => {
  const ws = await open(), agents = ws.agents
  const base = agents.get('werden-literature')!
  const make = (id: string, parentAgentId?: string) => ({ ...base, id, kind: 'custom' as const, hierarchy: parentAgentId ? { parentAgentId } : {} })
  const invalidHierarchy = expect.objectContaining({ code: 'INVALID_HIERARCHY' })
  const activeChildren = expect.objectContaining({ code: 'HAS_ACTIVE_CHILDREN' })
  expect(agents.getHierarchy('werden-supervisor')).toEqual({ depth: 0, visibility: 'topbar', parentAgentId: null })
  expect(agents.getHierarchy('werden-math-referee')).toEqual({ depth: 2, visibility: 'roster-only', parentAgentId: 'werden-math' })
  expect(() => agents.save(make('werden-orphan', 'missing'), 0)).toThrow(invalidHierarchy)
  expect(() => agents.save(make('werden-loop', 'werden-loop'), 0)).toThrow(invalidHierarchy)
  const parent = agents.save(make('werden-parent'), 0)
  expect(agents.getHierarchy(parent.id)).toEqual({ depth: 1, visibility: 'topbar', parentAgentId: null })
  const archived = agents.archive(agents.save(make('werden-former'), 0).id, 1)
  expect(() => agents.save(make('werden-orphan', archived.id), 0)).toThrow(invalidHierarchy)
  const child = agents.save({ ...make('werden-child', parent.id), runtime: 'codex' }, 0)
  expect(child).toMatchObject({ mode: 'subagent', visibility: 'roster-only', runtime: 'codex' })
  expect(() => agents.save({ ...child, hierarchy: { ...child.hierarchy, delegatableAgentIds: ['someone'] } }, child.revision)).toThrow(invalidHierarchy)
  expect(() => agents.save(make('werden-too-deep', child.id), 0)).toThrow(invalidHierarchy)
  expect(() => agents.save({ ...parent, hierarchy: { parentAgentId: child.id } }, parent.revision)).toThrow(invalidHierarchy)
  expect(() => agents.save({ ...parent, hierarchy: { parentAgentId: base.id } }, parent.revision)).toThrow(invalidHierarchy)
  expect(() => agents.save({ ...parent, mode: 'subagent' }, parent.revision)).toThrow(invalidHierarchy)
  const legacySubagent = agents.save({ ...make('werden-legacy-subagent'), mode: 'subagent' }, 0)
  expect(() => agents.save(make('werden-orphan', legacySubagent.id), 0)).toThrow(invalidHierarchy)
  expect(() => agents.archive(parent.id, parent.revision)).toThrow(activeChildren)
  expect(() => ws.archiveCustomPreset(parent.id, parent.revision)).toThrow(activeChildren)
  expect(agents.get(parent.id)).toEqual(parent)
  expect(agents.get('werden-too-deep')).toBeUndefined()
  const legacy = ws.reviseCustomPreset(child.id, { name: 'Legacy edit', prompt_text: 'Updated.' }, child.revision)
  expect(agents.get(child.id, legacy.revision)).toMatchObject({ mode: 'subagent', visibility: 'roster-only', runtime: 'codex', hierarchy: { parentAgentId: parent.id } })
  expect(agents.archive(child.id, legacy.revision).archived).toBe(true)
  expect(ws.archiveCustomPreset(parent.id, parent.revision).archived).toBe(true)
})

it('only admits an explicit L2 under its actual in-topic parent session', async () => {
  const ws = await open(), agents = ws.agents
  ws.upsertTopic({ id: 't', slug: 'topic', title: 'Study', phase: 'ideating', updatedAt: 0 }, 0)
  const bind = (sessionId: string, presetId: string, parentSessionId?: string) => ws.bindSession({ sessionId, presetId, title: sessionId, topicId: 't', ...(parentSessionId ? { parentSessionId } : {}) })
  const bad = expect.objectContaining({ code: 'INVALID_BINDING' })
  const mathChild = agents.get('werden-math-explorer')!
  expect(() => agents.save({ ...mathChild, hierarchy: { parentAgentId: 'werden-literature' } }, mathChild.revision)).toThrow(expect.objectContaining({ code: 'INVALID_HIERARCHY' }))
  bind('sup', 'werden-supervisor')
  bind('math', 'werden-math', 'sup')
  bind('lit', 'werden-literature')
  expect(() => bind('direct', mathChild.id)).toThrow(bad)
  expect(() => bind('skip', mathChild.id, 'sup')).toThrow(bad)
  expect(() => bind('wrong', mathChild.id, 'lit')).toThrow(bad)
  expect(bind('child', mathChild.id, 'math').parentSessionId).toBe('math')
  expect(() => bind('nested', 'werden-math-referee', 'child')).toThrow(bad)
  const standalone = agents.clone('werden-ideation', 'standalone', 'Standalone')
  bind('standalone', standalone.id)
  agents.save({ ...standalone, hierarchy: { parentAgentId: 'werden-math' } }, standalone.revision)
  const legacySubagent = agents.save({ ...standalone, id: 'legacy-nested', mode: 'subagent', hierarchy: {} }, 0)
  expect(() => bind('legacy-nested', legacySubagent.id, 'standalone')).toThrow(bad)
})

it('keeps a custom clone independent and retains archived revisions', async () => {
  const ws = await open(), agents = ws.agents
  const source = agents.save({ ...agents.get('werden-ideation')!, id: 'werden-reviewer',
    kind: 'custom', name: 'Reviewer', systemPrompt: 'Review the evidence.' }, 0)
  const clone = agents.clone(source.id, 'werden-reviewer-copy', 'Second reviewer')
  expect(clone).toMatchObject({ id: 'werden-reviewer-copy', name: 'Second reviewer', kind: 'custom',
    revision: 1, archived: false, systemPrompt: source.systemPrompt, permissions: source.permissions })
  expect(() => agents.clone(source.id, clone.id, 'Overwrite')).toThrow(conflict)
  const changed = agents.save({ ...clone, systemPrompt: 'Cross-check citations.' }, clone.revision)
  expect(() => agents.archive(clone.id, clone.revision)).toThrow(conflict)
  const archived = agents.archive(clone.id, changed.revision)
  expect(archived).toMatchObject({ revision: 3, archived: true })
  expect(agents.list().some(row => row.id === clone.id)).toBe(false)
  expect(agents.list(true)).toContainEqual(archived)
  expect(agents.get(clone.id, 1)).toEqual(clone)
  expect(existsSync(join(ws.pathFor('agentsRoot'), `${clone.id}.md`))).toBe(false)
  expect(agents.get(source.id)).toEqual(source)
})

it('pins each binding to the revision and runtime at admission across unload and restart', async () => {
  const ws = await open(), agents = ws.agents
  const base = agents.clone('werden-ideation', 'werden-custom-study', 'Custom study')
  ws.upsertTopic({ id: 't', slug: 'topic', title: 'Study', phase: 'ideating', updatedAt: 0 }, 0)
  const request = { sessionId: 'first', title: 'Study',
    topicId: 't', presetId: base.id }
  const first = ws.bindSession(request)
  expect(first).toMatchObject({ agentRevision: base.revision, runtime: 'dsh-native' })
  const builtin = agents.get('werden-ideation')!
  expect(() => agents.save({ ...builtin, runtime: 'codex' }, builtin.revision)).toThrow(expect.objectContaining({ code:'INVALID_AGENT_SPEC' }))
  const next = agents.save({ ...base, runtime: 'codex' }, base.revision)
  expect(ws.bindSession(request)).toEqual(first)
  const second = ws.bindSession({ ...request, sessionId: 'second' })
  expect(second).toMatchObject({ agentRevision: next.revision, runtime: 'codex' })
  await ctx.fiber.dispose()
  expect(ctx.get('werdenWorkspace')).toBeUndefined()
  ctx = new Context()
  const reopened = await open()
  expect(reopened.getBinding('first')).toEqual(first)
  expect(reopened.getBinding('second')).toEqual(second)
  expect(reopened.agents.get(base.id, first.agentRevision)).toEqual(base)
  expect(reopened.agents.get(base.id)).toEqual(next)
})

it('appends changed untouched defaults once and preserves user overrides and historical session pins', async () => {
  const ws = await open()
  const base = ws.agents.get('werden-literature')!
  const old = { ...base, systemPrompt: 'Previous shipped prompt.' }
  const ideation = ws.agents.get('werden-ideation')!
  const override = ws.agents.save({ ...ideation, systemPrompt: 'My own prompt.' }, ideation.revision)
  ws.upsertTopic({ id:'t', slug:'topic', title:'Study', phase:'ideating', updatedAt:0 }, 0)
  const pin = ws.bindSession({ sessionId:'original', title:'Study', topicId:'t', presetId:base.id })
  const path = workspace.resolveSciencePath(root, 'database')
  await ctx.fiber.dispose()
  const db = new DatabaseSync(path)
  try {
    db.prepare('UPDATE agent_revisions SET spec_json=? WHERE agent_id=? AND revision=1').run(JSON.stringify(old), base.id)
    db.prepare('DELETE FROM agent_revisions WHERE agent_id=?').run('werden-figures')
  } finally { db.close() }
  for (let launch = 0; launch < 2; launch++) {
    ctx = new Context()
    const reopened = await open()
    expect(reopened.agents.get(base.id)).toEqual({ ...base, revision:2, updatedAt:expect.any(String) })
    expect(reopened.getBinding(pin.sessionId)).toEqual(pin)
    expect(reopened.agents.get(base.id, pin.agentRevision)).toEqual(old)
    expect(reopened.agents.get(override.id)).toEqual(override)
    expect(reopened.agents.get('werden-figures')).toMatchObject({ kind:'builtin', revision:1, isModified:false })
    expect(existsSync(join(reopened.pathFor('agentsRoot'), `${base.id}.md`))).toBe(false)
    await ctx.fiber.dispose()
  }
})

it('appends a native repair once for a legacy overridden math child without touching its historical pin', async () => {
  const ws = await open()
  const id = 'werden-math-explorer'
  const { hierarchy: _hierarchy, visibility: _visibility, ...base } = ws.agents.get(id)!
  const old = { ...base, runtime: 'codex', mode: 'all', name: 'Edited name', systemPrompt: 'Custom prompt', isModified: true }
  ws.upsertTopic({ id: 't', slug: 'topic', title: 'Study', phase: 'ideating', updatedAt: 0 }, 0)
  ws.bindSession({ sessionId: 'coordinator', topicId: 't', title: 'Coordinator', presetId: 'werden-math' })
  const pin = ws.bindSession({ sessionId: 'historical', topicId: 't', title: 'Pinned', presetId: id, parentSessionId: 'coordinator' })
  await ctx.fiber.dispose()
  expect(ctx.get('werdenWorkspace')).toBeUndefined()
  const db = new DatabaseSync(workspace.resolveSciencePath(root, 'database'))
  try {
    db.prepare('UPDATE agent_revisions SET runtime=?, spec_json=? WHERE agent_id=?').run(old.runtime, JSON.stringify(old), id)
    db.prepare('UPDATE session_bindings SET doc=? WHERE id=?').run(JSON.stringify({ ...pin, runtime: old.runtime }), pin.sessionId)
  } finally { db.close() }
  for (let attempt = 0; attempt < 2; attempt++) {
    ctx = new Context()
    const reopened = await open()
    const head = reopened.agents.get(id)
    expect(head).toMatchObject({ revision: 2, runtime: 'dsh-native', mode: 'subagent', visibility: 'roster-only',
      hierarchy: { parentAgentId: 'werden-math' }, name: old.name, systemPrompt: old.systemPrompt, isModified: true })
    expect(reopened.agents.get(id, 1)).toEqual(old)
    expect(reopened.agents.exportMarkdown(id, 1)).toContain('runtime: "codex"')
    expect(reopened.getBinding(pin.sessionId)).toEqual({ ...pin, runtime: 'codex' })
    expect(readFileSync(join(reopened.pathFor('agentsRoot'), `${id}.md`), 'utf8')).toContain('runtime: "dsh-native"')
    await ctx.fiber.dispose()
  }
})

it('retains a historical custom agent with a newly reserved ID without replacing it on reset', async () => {
  const ws = await open()
  const id = 'werden-figures'
  const collision = { ...ws.agents.get(id)!, kind:'custom', name:'My figures', isModified:true }
  await ctx.fiber.dispose()
  const db = new DatabaseSync(workspace.resolveSciencePath(root, 'database'))
  try { db.prepare('UPDATE agent_revisions SET spec_json=? WHERE agent_id=?').run(JSON.stringify(collision), id) }
  finally { db.close() }
  ctx = new Context()
  const reopened = await open()
  expect(reopened.agents.get(id)).toEqual(collision)
  expect(readFileSync(join(reopened.pathFor('agentsRoot'), `${id}.md`), 'utf8')).toContain('My figures')
  expect(() => reopened.agents.resetBuiltin(id, 1)).toThrow(expect.objectContaining({ code:'INVALID_AGENT_SPEC' }))
  expect(reopened.agents.clone(id, 'my-figures', 'Preserved')).toMatchObject({ kind:'custom', revision:1 })
  expect(reopened.agents.archive(id, 1)).toMatchObject({ kind:'custom', archived:true, revision:2 })
})

it('publishes only committed Markdown when nested or outer transactions roll back', async () => {
  const ws = await open(), agents = ws.agents
  const base = agents.get('werden-literature')!
  const path = join(ws.pathFor('agentsRoot'), `${base.id}.md`)
  const kept = ws.transaction(() => {
    const outer = agents.save({ ...base, systemPrompt: 'Keep this revision.' }, base.revision)
    expect(() => ws.transaction(() => {
      agents.save({ ...outer, systemPrompt: 'Discard this revision.' }, outer.revision)
      throw new Error('abort inner')
    })).toThrow('abort inner')
    expect(agents.get(base.id)).toEqual(outer)
    expect(existsSync(path)).toBe(false)
    return outer
  })
  const markdown = readFileSync(path, 'utf8')
  expect(markdown).toContain(kept.systemPrompt)
  expect(() => ws.transaction(() => {
    agents.resetBuiltin(base.id, kept.revision)
    throw new Error('abort outer')
  })).toThrow('abort outer')
  expect(readFileSync(path, 'utf8')).toBe(markdown)
  expect(agents.get(base.id)).toEqual(kept)
  expect(agents.get(base.id, kept.revision + 1)).toBeUndefined()
})

it('backs up the v3 database and recovers the custom revision used by an older session', async () => {
  const path = workspace.resolveSciencePath(root, 'database')
  mkdirSync(dirname(path), { recursive: true })
  const id = 'werden-legacy'
  const first = { id, revision: 1, spec: { name: 'Original', prompt_text: 'First prompt.' } }
  const second = { id, revision: 2, spec: { name: 'Updated', prompt_text: 'Second prompt.' } }
  const binding = { sessionId: 'legacy-session', topicId: 'topic', nodeId: null,
    role: 'topic', presetId: id, parentSessionId: null, title: 'Legacy study' }
  const db = new DatabaseSync(path)
  try {
    db.exec(`CREATE TABLE topics(id TEXT PRIMARY KEY,slug TEXT NOT NULL UNIQUE,doc TEXT NOT NULL);
      CREATE TABLE custom_presets(id TEXT PRIMARY KEY,doc TEXT NOT NULL);
      CREATE TABLE session_bindings(id TEXT PRIMARY KEY,topic TEXT,node TEXT,doc TEXT NOT NULL);
      CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT,type TEXT NOT NULL,payload TEXT NOT NULL);
      PRAGMA user_version=3;`)
    db.prepare('INSERT INTO topics VALUES (?,?,?)').run('topic', 'topic', JSON.stringify({ id: 'topic', slug: 'topic', title: 'Study', phase: 'ideating', updatedAt: 0 }))
    db.prepare('INSERT INTO custom_presets VALUES (?,?)').run(id, JSON.stringify(second))
    db.prepare('INSERT INTO session_bindings VALUES (?,?,NULL,?)').run(binding.sessionId, 'topic', JSON.stringify(binding))
    const event = db.prepare('INSERT INTO events(type,payload) VALUES (?,?)')
    event.run('preset-upserted', JSON.stringify(first))
    event.run('session-bound', JSON.stringify(binding))
    event.run('preset-upserted', JSON.stringify(second))
  } finally { db.close() }
  const ws = await open()
  expect(ws.agents.get(id, 1)).toMatchObject({ name: 'Original', systemPrompt: 'First prompt.' })
  expect(ws.agents.get(id)).toMatchObject({ revision: 2, name: 'Updated', systemPrompt: 'Second prompt.' })
  expect(ws.getBinding(binding.sessionId)).toEqual({ sessionId: binding.sessionId, topicId: binding.topicId, presetId: id, title: binding.title, agentRevision: 1, runtime: 'dsh-native' })
  const backup = new DatabaseSync(`${path}.v3.backup`, { readOnly: true })
  try {
    expect(backup.prepare('PRAGMA user_version').get()?.user_version).toBe(3)
    expect(backup.prepare('SELECT doc FROM session_bindings WHERE id=?').get(binding.sessionId)?.doc).toBe(JSON.stringify(binding))
    expect(backup.prepare('SELECT count(*) AS n FROM events').get()?.n).toBe(3)
  } finally { backup.close() }
})

it('allows blank systemPrompt for newly created custom agents while rejecting blank builtin/external prompts and null bytes', async () => {
  const ws = await open(), agents = ws.agents
  const template = agents.get('werden-ideation')!
  const blankCustom = agents.save({
    ...template,
    id: 'werden-blank-dossier',
    kind: 'custom',
    name: '新智能体',
    role: '点击填写一句话职责',
    skills: [],
    plugins: [],
    mcpServers: [],
    systemPrompt: '',
  }, 0)
  expect(blankCustom).toMatchObject({
    id: 'werden-blank-dossier',
    kind: 'custom',
    revision: 1,
    systemPrompt: '',
    isModified: true,
  })
  const exported = agents.exportMarkdown(blankCustom.id)
  expect(exported).toContain('id: "werden-blank-dossier"')
  expect(exported.endsWith('---\n\n')).toBe(true)

  expect(() => agents.save({ ...template, systemPrompt: '' }, template.revision))
    .toThrow(expect.objectContaining({ code: 'INVALID_AGENT_SPEC' }))
  expect(() => agents.save({ ...blankCustom, systemPrompt: 'bad\0prompt' }, blankCustom.revision))
    .toThrow(expect.objectContaining({ code: 'INVALID_AGENT_SPEC' }))
})
