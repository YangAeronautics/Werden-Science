import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import * as workspace from '../src/index.ts'

async function open(root: string) {
  const ctx = new Context()
  await ctx.plugin(workspace, { dataRoot: root }).await()
  return { ctx, ws: ctx.werdenWorkspace, close: () => ctx.fiber.dispose() }
}

it('upgrades v8 to the current schema just once with a restorable database and untouched graph, root identity, sessions and files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-v8-'))
  const path = workspace.resolveSciencePath(root, 'database'), manifestPath = workspace.resolveSciencePath(root, 'manifest')
  const manifest = () => JSON.parse(readFileSync(manifestPath, 'utf8'))
  let service = await open(root)
  try {
    const { ws } = service
    ws.upsertTopic({ id: 't', slug: 'topic', title: 'test', phase: 'ideating', updatedAt: 0 })
    ws.bindSession({ sessionId: 's', topicId: 't', presetId: 'werden-supervisor', title: 'root' })
    const a = await ws.createObject('idea', 't', { title: 'hypothesis' })
    const b = await ws.createObject('experiment', 't', { title: 'experiment' })
    ws.upsertObjectEdge({ id: 'e', fromObjectId: a.id, toObjectId: b.id, createdInTopicId: 't', relation: 'derives' })
    await ws.objects.writeDraft(a.id, 'notes.md', 'immutable', 0)
    const graph = ws.topicObjectSnapshot('t'), sessions = ws.listBindings(), rootId = manifest().rootId
    await service.close()
    // Materialize the exact pre-decision schema in a throwaway, detached database.
    const seed = new DatabaseSync(path)
    try { seed.exec('DROP TABLE object_decisions; PRAGMA user_version=8;') } finally { seed.close() }
    writeFileSync(manifestPath, JSON.stringify({ ...manifest(), schemaVersion: 8 }))
    for (let restart = 0; restart < 2; restart++) {
      service = await open(root)
      expect(manifest()).toMatchObject({ rootId, schemaVersion: workspace.WORKSPACE_SCHEMA_VERSION })
      expect(service.ws.topicObjectSnapshot('t')).toEqual(graph)
      expect(service.ws.listBindings()).toEqual(sessions)
      expect(await service.ws.objects.read(a.id, 'notes.md')).toBe('immutable')
      expect(service.ws.objectDecisions.pending('s', 't')).toEqual([])
      await service.close()
    }
    for (const [file, version] of [[`${path}.v8.backup`, 8], [path, workspace.WORKSPACE_SCHEMA_VERSION]] as const) {
      const db = new DatabaseSync(file, { readOnly: true })
      try {
        expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(version)
        expect(db.prepare('SELECT COUNT(*) n FROM topic_objects').get()?.n).toBe(2)
        expect(db.prepare('SELECT COUNT(*) n FROM object_edges').get()?.n).toBe(1)
        expect(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='object_decisions'").get()?.n).toBe(version === workspace.WORKSPACE_SCHEMA_VERSION ? 1 : 0)
      } finally { db.close() }
    }
  } finally { await service.close(); rmSync(root, { recursive: true, force: true }) }
})

it('restores pending and declined, never retries accepted/applying, and only trusts exact durable object receipts', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-decision-restart-'))
  let service = await open(root)
  try {
    const { ws } = service
    ws.upsertTopic({ id: 't', slug: 'topic', title: 'test', phase: 'ideating', updatedAt: 0 })
    const provenance = { topicId: 't', sessionId: 's', agentId: 'werden-literature', turnSeq: 1, createdAt: Date.now() }
    ws.bindSession({ sessionId: 's', topicId: 't', presetId: provenance.agentId, title: 'test-operator' })
    const { id: objectId } = await ws.createObject('survey', 't')
    const survey = (ownership: string) => ({ schemaVersion: 1, brief: { mode: 'whale', domain: 'synthetic database test', researchQuestions: [] },
      cognition: { taxonomy: { axes: [], branches: [], milestones: [], emptyCells: [], straddlers: [] }, comparison: { fields: [], rows: [] },
        insights: { consensus: [], contradictions: [], opportunities: [{ id: 'gap', kind: 'validated_gap', origin: 'method_limit', title: 'test gap',
          statement: 'unmeasured response', whyItMatters: 'compare methods', ownership,
          validation: { altPhrasingsSearched: ['a', 'b'], recentVenuesChecked: true, arxivChecked: true, evidenceOfAbsence: 'test only', confidence: 'low' } }] } }, papers: [] })
    await ws.objects.writeStructuredDoc(objectId, 'survey', survey('ai_suggested'), 0)
    const journal = ws.objectDecisions
    const start = ws.latestEventSeq()
    const create = (summary: string) => journal.create({ sessionId: 's', displaySessionId: 's', objectId, topicId: 't', authorization: 'workspace-write',
      action: 'survey-gap', toolName: 'werden_survey_confirm_gap', presetId: provenance.agentId, agentRevision: 1, headRevision: 1,
      toolCall: { id: 'call', rootCallId: 'call', seq: 2, turnSeq: 1, approvalId: 'ask' },
      version: 0, origin: 'tool', expectedRevision: 1, documentHash: ws.objects.inputStamp(objectId).docHash!, payload: { provenance, gapId: 'gap' }, summary })
    const decide = (label: string, decision: 'accept' | 'decline' = 'accept') => {
      const row = create(label)
      return journal.admit(row, { decision, expectedRevision: 1, digest: row.digest }).record
    }
    expect(() => ws.transaction(() => { create('abort'); throw Error('rollback') })).toThrow('rollback')
    expect(ws.latestEventSeq()).toBe(start)
    const pending = create('pending')
    expect(create('pending').id).toBe(pending.id)
    expect(() => journal.get(pending.id, 'foreign', 't')).toThrow()
    const declined = decide('decline', 'decline'), accepted = decide('accepted'), interrupted = journal.begin(decide('interrupted'))
    const committed = journal.begin(decide('committed'))
    const document = survey('user_confirmed')
    await ws.objects.writeStructuredDoc(objectId, 'survey', document, 1, provenance,
      Object.assign(() => { expect(journal.get(committed.id, 's', 't')).toEqual(committed) }, { decision: { id: committed.id, digest: committed.digest, revision: 2 } }))
    const events = ws.eventsSince(start).filter(event => event.type === 'object-decision-changed')
    expect(events.length).toBeGreaterThan(0)
    expect(events.every(row => JSON.stringify(row.payload) === JSON.stringify({ sessionId: 's', topicId: 't' }))).toBe(true)
    await service.close()
    for (let index = 0; index < 2; index++) {
      service = await open(root)
      const current = service.ws.objectDecisions
      expect(current.pending('s', 't')).toEqual([pending])
      expect(current.get(declined.id, 's', 't')).toEqual(declined)
      expect(current.get(accepted.id, 's', 't').status).toBe('failed')
      expect(current.get(interrupted.id, 's', 't').status).toBe('unknown')
      expect(current.get(committed.id, 's', 't')).toMatchObject({ status: 'applied', draftRevision: 2 })
      expect((await service.ws.objects.inspect(objectId)).draftRevision).toBe(2)
      expect(JSON.parse(await service.ws.objects.read(objectId, 'survey.json'))).toEqual(document)
      if (index === 1) {
        vi.spyOn(Date, 'now').mockReturnValue(pending.expiresAt)
        expect(current.pending('s', 't')).toEqual([])
        expect(() => current.admit(pending, { decision: 'accept', digest: pending.digest, expectedRevision: 1 })).toThrow('过期')
        vi.restoreAllMocks()
      }
      await service.close()
    }
  } finally { vi.restoreAllMocks(); await service.close(); rmSync(root, { recursive: true, force: true }) }
})
