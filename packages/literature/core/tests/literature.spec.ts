import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as agents from '@werden-science/dsh-agents'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import * as literature from '../src/index.ts'

it('binds tools to the literature domain, saves a real note, and withdraws the domain on disable', async () => {
  const ctx = new Context(), root = mkdtempSync(join(tmpdir(), 'werden-note-'))
  try {
    ctx.provide('workspaceRegistry', { create: async () => ({ id: 'science-root' }) })
    ctx.provide('sessionController', { create: async (r: {sessionId: string; agentPreset: string}) => r })
    await ctx.plugin(workspace, { dataRoot: root }).await()
    await ctx.plugin(agents).await()
    const fiber = ctx.plugin(literature); await fiber.await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't', slug: 'survey', title: '调查', phase: 'surveying', updatedAt: 0 })
    const objectId = (await ctx.werdenObjects.create('survey', 't')).id
    const sup = await ctx.werdenAgents.ensureSession({ presetId: 'werden-supervisor', topicId: 't' })
    const b = await ctx.werdenAgents.ensureSession({ presetId: 'werden-literature', topicId: 't' })
    const tools = ctx.werdenAgents.listDomains()[0]!.tools as readonly ToolDefinition[]
    expect(tools.map(x => x.name)).toEqual(expect.arrayContaining(['literature_save_survey_note','werden_library_search','werden_paper_import','werden_paper_search_external','werden_material_pin','werden_material_search','werden_survey_card_upsert','werden_survey_report_write','werden_evidence_audit']))
    const discipline = ctx.werdenAgents.listDomains()[0]!.promptSection
    const mentioned = discipline.match(/werden_[a-z_]+/g) ?? []
    expect(mentioned).toContain('werden_evidence_audit')
    expect(mentioned.every(name => tools.some(tool => tool.name === name))).toBe(true)
    const tool = tools.find(x => x.name === 'literature_save_survey_note')!
    const args = { objectId, expectedDraftRevision: 0, title: '测量方法', markdown: '来源尚待复核。' }
    const exec = (id: string, signal = new AbortController().signal) => ({ rootCallId: 'note-call', agent: { id, session: { snapshotEvents: () => [
      { type: 'turn/start', seq: 9, data: { turn: 1 } }, { type: 'tool/call', seq: 11, data: { turn: 1, callId: 'note-call' } },
    ] } }, signal }) as ToolRunContext
    await expect(tool.execute(args, exec('foreign'))).rejects.toThrow('文献会话')
    await expect(tool.execute(args, exec(sup.sessionId))).rejects.toThrow('文献会话')
    await expect(tool.execute({...args, markdown: ' '}, exec(b.sessionId))).rejects.toThrow('正文')
    const abort = new Error('abort'); await expect(tool.execute(args, exec(b.sessionId, AbortSignal.abort(abort)))).rejects.toBe(abort)
    const result = await tool.execute(args, exec(b.sessionId)) as {
      topicId: string
      objectId: string
      address: string
      file: string
      draftRevision: number
      title: string
      degraded: boolean
      reason: string
    }
    expect(result.address).toBe(`werden:survey/${objectId}`)
    expect(await ctx.werdenObjects.read(objectId, result.file)).toContain(args.markdown)
    expect(await ctx.werdenObjects.inspect(objectId)).toMatchObject({ provenance: { topicId: 't', sessionId: b.sessionId, turnSeq: 9 } })
    expect(existsSync(join(ws.topicDir('survey'), 'surveys'))).toBe(false)
    expect(tool.output.presentationMeta?.(args, result)).toEqual({
      ...result,
      kind: 'artifact',
      artifactType: 'survey-note',
      deliverableKind: 'note',
      summary: 'Markdown 调研笔记 · 待核验',
      version: null,
      verifiedCount: 0,
      degradedReason: '',
    })
    await fiber.dispose()
    expect(ctx.get('werdenLiterature')).toBeUndefined()
    expect(ctx.werdenAgents.listDomains()).toEqual([])
    expect(() => ctx.werdenAgents.dispatch(sup.sessionId, {presetId: 'werden-literature', topicId: 't', task: '调研'})).toThrow('板块未启用')
  } finally { await ctx.fiber.dispose(); rmSync(root, { recursive: true, force: true }) }
})
