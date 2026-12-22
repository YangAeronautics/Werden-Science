import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { apply as workspace } from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import { projectCanvas } from '../src/canvas-projection.ts'
import { readManagedResource } from '../src/resources.ts'

it('projects an external reference, then shares the same Object with independent placement', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-bridge-canvas-'))
  const ctx = new Context()
  const fiber = ctx.plugin(workspace, { dataRoot: root })
  try {
    await fiber.await()
    const ws = ctx.werdenWorkspace
    for (const id of ['a', 'b']) ws.upsertTopic({ id, slug: id, title: id.toUpperCase(), phase: 'ideating', updatedAt: 0 })
    const source = await ws.createObject('figure', 'a', { title: 'Figure', position: { x: 8, y: 10 } })
    const target = await ws.createObject('idea', 'b', { title: 'Idea', position: { x: 35, y: 50 } })
    ws.upsertObjectEdge({ id: 'ref', fromObjectId: source.id, toObjectId: target.id, relation: 'inspires', createdInTopicId: 'b' })
    expect(projectCanvas(ws, 'b')).toMatchObject({
      ghostObjects: [{ objectId: source.id, originTopicId: 'a' }], nodes: [{ id: target.id }],
      edges: [{ fromNodeId: source.id, toNodeId: target.id, crossTopic: true }],
    })
    expect(projectCanvas(ws).topicEdges).toMatchObject([{ crossEdgeIds: ['ref'], crossObjectIds: [source.id, target.id] }])
    ws.shareObject('b', source.id, { x: 100, y: 120 })
    expect(projectCanvas(ws, 'b')).toMatchObject({ ghostObjects: [], edges: [{ crossTopic: false }] })
    expect(projectCanvas(ws, 'b').nodes.find(node => node.id === source.id)).toMatchObject({ sharedTopicCount: 2, position: { x: 100, y: 120 } })
    expect(projectCanvas(ws, 'a').nodes[0]?.position).toEqual({ x: 8, y: 10 })
    const run = ws.runs.create({ agentId: 'figures', agentRevision: 1, runtime: 'dsh-native', summary: 'working on the figure', objectId: source.id })
    ws.runs.update(run.runId, { status: 'running' })
    expect(projectCanvas(ws, 'a').nodes[0]?.status).toBe('updating')
    ws.runs.update(run.runId, { status: 'completed' })
    expect(projectCanvas(ws, 'a').nodes[0]?.status).toBe('idle')
    expect(projectCanvas(ws).topicEdges).toMatchObject([{ sharedObjectIds: [source.id] }])
    const store = ctx.werdenObjects
    await store.writeDraft(source.id, 'figure.svg', '<svg/>', 0)
    await store.saveVersion(source.id, 1)
    const address = `werden:figure/${source.id}`
    expect(await readManagedResource(ws, store, address, 1)).toEqual({ address, version: 1, text: '<svg/>' })
    await expect(readManagedResource(ws, store, `werden:dataset/${source.id}`, 1)).rejects.toMatchObject({ status: 404 })
    await fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
