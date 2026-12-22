import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

it('shares one object with independent placement revisions and archives only its last live scope', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-placements-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    for (const id of ['a', 'b', 'c']) ws.upsertTopic({ id, slug: id, title: id.toUpperCase(), phase: 'ideating', updatedAt: 0 })
    const shared = await ws.createObject('idea', 'a', { title: 'Proposal', position: { x: 2, y: 3 } })
    const target = await ws.createObject('experiment', 'b', { title: 'Experiment' })
    const db = new DatabaseSync(ws.pathFor('database'))
    try {
      expect(() => db.prepare("INSERT INTO objects VALUES ('orphan','idea','a','active','{}',NULL)").run()).toThrow(/reserved before activation/)
      expect(() => db.prepare('DELETE FROM topic_objects WHERE object_id=?').run(shared.id)).toThrow(/requires an active placement/)
    } finally { db.close() }
    expect(() => ws.upsertObjectEdge({ id: 'e', fromObjectId: shared.id, toObjectId: target.id, relation: 'tests' })).toThrow(expect.objectContaining({ code: 'INVALID_RELATION' }))
    ws.upsertObjectEdge({ id: 'e', fromObjectId: shared.id, toObjectId: target.id, relation: 'inspires' })
    expect(ws.topicObjectSnapshot('b').ghostObjects).toEqual([{ objectId: shared.id, kind: 'idea', title: 'Proposal', originTopicId: 'a', originTopicTitle: 'A' }])
    ws.shareObject('b', shared.id, { x: 10, y: 20 })
    const snapshot = ws.topicObjectSnapshot('b')
    expect(snapshot.ghostObjects).toEqual([])
    expect(snapshot.objectEdges[0]?.crossTopic).toBe(false)
    expect(snapshot.objects.find(row => row.objectId === shared.id)?.activeReferenceCount).toBe(2)
    const moved = ws.moveTopicObject('b', shared.id, { x: 11, y: 21 }, 1)
    expect(moved).toMatchObject({ x: 11, y: 21, role: 'shared', revision: 2 })
    const projected = async (topic?: string) => (await ws.questionCanvasSnapshot(topic)).objects.find(row => row.objectId === shared.id)
    expect(await projected('b')).toMatchObject({ sharedTopicCount: 2, placement: moved })
    expect((await projected('a'))?.placement).toMatchObject({topicId:'a',role:'primary',x:2,y:3,revision:1})
    expect((await projected())?.placement).toBeUndefined()
    expect(await projected('c')).toBeUndefined()
    expect(ws.objectPlacements('a')[0]).toMatchObject({ x: 2, y: 3, role: 'primary', revision: 1 })
    expect(() => ws.moveTopicObject('b', shared.id, { x: 0, y: 0 }, 1)).toThrow(expect.objectContaining({ code: 'VERSION_CONFLICT' }))
    expect(() => ws.shareObject('c', shared.id, { x: Infinity, y: 0 })).toThrow(expect.objectContaining({ code: 'INVALID_POSITION' }))
    const overview = ws.canvasObjectGraph()
    expect(overview.topicCanvases).toHaveLength(3)
    expect(overview.topicCanvases.find(canvas => canvas.topicId === 'b')?.edges[0]).toMatchObject({ id: 'e', fromNodeId: shared.id, toNodeId: target.id })
    expect(ws.canvasObjectGraph('b').topicCanvases).toEqual([])
    const temporary = ws.shareObject('c', shared.id)
    expect(ws.removeTopicObject('c', shared.id, temporary.revision)).toEqual({ archived: false })
    expect(ws.objectPlacements('c')).toEqual([])
    ws.archiveGraph('topic', 'a', 1)
    expect(ws.activeObjectReferenceCount(shared.id)).toBe(1)
    await expect(ws.getActiveObjectScope(shared.id, 'a')).resolves.toBeNull()
    await expect(ws.getActiveObjectScope(shared.id, 'b')).resolves.toMatchObject({ topicId: 'b', topicIds: ['b'] })
    await ctx.werdenObjects.writeDraft(shared.id, 'plan.md', 'still writable', 0)
    expect(ws.removeTopicObject('b', shared.id, moved.revision)).toEqual({ archived: true })
    expect(ws.topicObjectSnapshot('b').objects.map(row => row.objectId)).toEqual([target.id])
    expect(ws.topicObjectSnapshot('b', true).objects.find(row => row.objectId === shared.id)?.state).toBe('archived')
    await expect(ctx.werdenObjects.writeDraft(shared.id, 'plan.md', 'forbidden', 1)).rejects.toMatchObject({ code: 'OBJECT_ARCHIVED' })
    await expect(ctx.werdenObjects.read(shared.id, 'plan.md')).resolves.toBe('still writable')
  } finally {
    await ctx.fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
    rmSync(root, { recursive: true, force: true })
  }
})
