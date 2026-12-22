import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as workspace from '@werden-science/dsh-workspace'
import * as agents from '@werden-science/dsh-agents'
import * as manuscript from '../src/index.ts'

describe('medical-imrad built-in offline manuscript template', () => {
  it('imports medical-imrad IMRaD + STROBE sections offline and rejects version conflicts cleanly', async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), 'werden-med-imrad-'))
    const ctx = new Context()
    ctx.provide('sessionController', { create: async () => ({ sessionId: 's' }), prompt: async () => ({}), events: async () => ({ records: [] }), cancel: () => {} } as never)
    ctx.provide('workspaceRegistry', { resolveByPath: () => undefined } as never)
    ctx.provide('agents', { list: () => [], get: () => undefined } as never)

    const wsFiber = ctx.plugin(workspace, { dataRoot })
    await wsFiber.await()
    const agentsFiber = ctx.plugin(agents)
    await agentsFiber.await()
    const msFiber = ctx.plugin(manuscript)
    await msFiber.await()

    try {
      const ws = ctx.werdenWorkspace
      ws.upsertTopic({ id: 't-ms', title: '老年队列手稿', slug: 'aging-ms', phase: 'writing', updatedAt: 1 })
      const obj = await ws.createObject('manuscript', 't-ms', { title: 'STROBE 队列论文', position: { x: 0, y: 0 } })
      const signal = new AbortController().signal

      const res = await manuscript.importManuscriptTemplate(
        ws,
        { objectId: obj.id, templateId: 'medical-imrad', expectedDraftRevision: 0 },
        signal,
      )
      expect(res.templateMeta.templateId).toBe('medical-imrad')
      expect(res.writtenPaths).toContain('main.tex')
      expect(res.writtenPaths).toContain('sections/2_methods.tex')
      expect(res.writtenPaths).toContain('sections/6_strobe_checklist.tex')

      const mainTex = await ws.objects.read(obj.id, 'main.tex')
      expect(mainTex).toContain('\\input{sections/6_strobe_checklist}')

      // Failure boundary: wrong expectedDraftRevision
      await expect(
        manuscript.importManuscriptTemplate(
          ws,
          { objectId: obj.id, templateId: 'medical-imrad', expectedDraftRevision: 0 },
          signal,
        ),
      ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
    } finally {
      await msFiber.dispose()
      await agentsFiber.dispose()
      await wsFiber.dispose()
      await ctx.fiber.dispose()
      rmSync(dataRoot, { recursive: true, force: true })
    }
  })
})
