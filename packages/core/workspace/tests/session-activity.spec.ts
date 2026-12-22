import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import * as workspace from '../src/index.ts'

it('stamps session activity without bumping revision or appending an event', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-session-activity-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't', slug: 'topic', title: 'Topic', phase: 'ideating', updatedAt: 1 }, 0)
    const admitted = ws.bindSession({ sessionId: 's', topicId: 't', presetId: 'werden-supervisor', title: '小准' })
    expect(admitted.updatedAt).toEqual(expect.any(Number))
    expect(admitted.revision).toBe(1)
    expect(ws.bindSession({ sessionId: 's', topicId: 't', presetId: 'werden-supervisor', title: '小准' })).toEqual(admitted)
    expect(() => ws.bindSession({ sessionId: 's', topicId: 't', presetId: 'werden-supervisor', title: '另一个标题' })).toThrow(expect.objectContaining({ code: 'SESSION_ALREADY_BOUND' }))

    const seq = ws.latestEventSeq()
    const stamp = admitted.updatedAt ?? 0
    expect(ws.noteSessionActivity('s', stamp + 999)).toBe(false)
    expect(ws.noteSessionActivity('missing', stamp + 5_000)).toBe(false)
    expect(ws.noteSessionActivity('s', 1.5)).toBe(false)
    expect(ws.getBinding('s')?.updatedAt).toBe(stamp)
    expect(ws.noteSessionActivity('s', stamp + 1_000)).toBe(true)
    expect(ws.getBinding('s')).toMatchObject({ updatedAt: stamp + 1_000, revision: 1, title: '小准' })
    expect(ws.latestEventSeq()).toBe(seq)

    const renamed = ws.renameBinding('s', '单摆', 1)
    expect(renamed).toMatchObject({ revision: 2, title: '单摆' })
    expect(renamed.updatedAt).toBeGreaterThanOrEqual(stamp)
    expect(renamed.updatedAt).toBeLessThanOrEqual(Date.now())

    ws.archiveBinding('s', 2)
    expect(ws.noteSessionActivity('s', stamp + 10_000)).toBe(false)
    expect(ws.getBinding('s', true)?.updatedAt).toBe(renamed.updatedAt)
    expect(admitted.titleOrigin).toBe('preset')
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

it('shows the host session title and leaves a user pin in place', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-session-title-'))
  const ctx = new Context()
  try {
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't', slug: 'topic', title: 'Topic', phase: 'ideating', updatedAt: 1 }, 0)
    const admitted = ws.bindSession({ sessionId: 's', topicId: 't', presetId: 'werden-supervisor', title: '小准 · 课题总控' })
    const seq = ws.latestEventSeq()
    expect(ws.adoptHostTitle('s', '  单摆周期  ')).toBe(true)
    expect(ws.getBinding('s')).toMatchObject({ title: '单摆周期', titleOrigin: 'host', revision: admitted.revision })
    expect(ws.eventsSince(seq).at(-1)).toMatchObject({ type: 'session-retitled', payload: { sessionId: 's', title: '单摆周期', titleOrigin: 'host' } })
    expect(ws.adoptHostTitle('s', '单摆周期')).toBe(false)
    expect(ws.adoptHostTitle('s', '   ')).toBe(false)
    const renamed = ws.renameBinding('s', '我的题目', admitted.revision ?? 1)
    expect(renamed.titleOrigin).toBe('user')
    expect(ws.adoptHostTitle('s', '模型又起了一个')).toBe(false)
    expect(ws.getBinding('s')?.title).toBe('我的题目')
    expect(ws.adoptHostTitle('s', '宿主里手改的', 'user')).toBe(true)
    expect(ws.getBinding('s')).toMatchObject({ title: '宿主里手改的', titleOrigin: 'user' })
  } finally {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
