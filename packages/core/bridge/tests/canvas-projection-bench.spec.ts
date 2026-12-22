import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { Context } from '@deepseek-ai/cordis'
import { apply as workspace } from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import { projectCanvas } from '../src/canvas-projection.ts'

/**
 * Entering the workbench reads this projection. It used to re-read the whole
 * object graph once per topic (24×20 measured 576ms; the bulk read measured 7.6ms).
 * One bulk read plus in-memory slices has to stay a small fraction of that.
 */
it('projects a multi-topic canvas without re-reading the graph per topic', async () => {
  const topics = 24
  const perTopic = 20
  const root = mkdtempSync(join(tmpdir(), 'werden-canvas-bench-'))
  const ctx = new Context()
  const fiber = ctx.plugin(workspace, { dataRoot: root })
  try {
    await fiber.await()
    const ws = ctx.werdenWorkspace
    for (let t = 0; t < topics; t += 1) {
      const id = `t${t}`
      ws.upsertTopic({ id, slug: id, title: `Topic ${t}`, phase: 'ideating', updatedAt: 0 })
    }
    const ids: string[] = []
    for (let t = 0; t < topics; t += 1) {
      for (let n = 0; n < perTopic; n += 1) {
        const created = await ws.createObject('idea', `t${t}`, { title: `Idea ${t}-${n}`, position: { x: n, y: t } })
        ids.push(created.id)
      }
    }
    for (let t = 0; t < topics; t += 1) {
      const base = t * perTopic
      ws.upsertObjectEdge({
        id: `e${t}`,
        fromObjectId: ids[base]!,
        toObjectId: ids[base + 1]!,
        relation: 'inspires',
        createdInTopicId: `t${t}`,
      })
      if (t > 0) {
        ws.upsertObjectEdge({
          id: `x${t}`,
          fromObjectId: ids[0]!,
          toObjectId: ids[base]!,
          relation: 'inspires',
          createdInTopicId: 't0',
        })
      }
    }
    const onceStarted = performance.now()
    ws.topicObjectSnapshot()
    const once = performance.now() - onceStarted
    const started = performance.now()
    const projected = projectCanvas(ws)
    const elapsed = performance.now() - started
    expect(projected.topics).toHaveLength(topics)
    expect(projected.nodes).toHaveLength(topics * perTopic)
    expect(projected.topicCanvases).toHaveLength(topics)
    expect(projected.topicCanvases?.find(canvas => canvas.topicId === 't1')?.edges.length).toBeGreaterThan(0)
    // The old per-topic re-read was ~576ms here, about 25× a single snapshot.
    expect(elapsed).toBeLessThan(once * 6 + 20)
    expect(elapsed).toBeLessThan(80)
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
}, 120_000)
