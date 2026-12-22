import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { docTools } from '../src/doc-tools.ts'
import { createWorkingDocsContributor, renderWorkingDocsContext } from '../src/working-docs-contributor.ts'
import { isReadOnlyTool } from '../src/decorate.ts'
import { rolePermitsTool } from '../src/role-tools.ts'

describe('working-doc tools', () => {
  let ctx: Context, root: string, ws: workspace.WerdenWorkspaceService
  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'werden-doc-tools-'))
    ctx = new Context()
    await ctx.plugin(workspace, { dataRoot: root }).await()
    ws = ctx.werdenWorkspace
    for (const id of ['a', 'b']) ws.upsertTopic({ id, slug: id, title: id, updatedAt: 0, phase: 'ideating' })
  })
  afterEach(async () => {
    await ctx.fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
    rmSync(root, { recursive: true, force: true })
  })
  function session(presetId = 'werden-math', topicId = 'a') {
    const b = ws.bindSession({ sessionId: `${topicId}-${presetId}`, presetId, topicId, title: 'Test' })
    const tools = docTools(ws, b), controller = new AbortController()
    const events = [{ type: 'turn/start', seq: 8, data: { turn: 2 } }, { type: 'tool/call', seq: 9, data: { turn: 2, callId: 'root' } }]
    const exec = { rootCallId: 'root', signal: controller.signal, agent: { id: b.sessionId, session: { snapshotEvents: () => events } } } as unknown as ToolRunContext
    return { tools, b, exec, controller, call: (name: string, args: Record<string, unknown>) => tools.find(t => t.name === `werden_doc_${name}`)!.execute(args, exec) }
  }

  it('uploads, lists, reads page-wise and searches with card metadata', async () => {
    const { tools, call, b } = session()
    expect(tools.map(t => t.name)).toEqual(['werden_doc_upload', 'werden_doc_search', 'werden_doc_manage'])
    const upload = tools.find(t => t.name === 'werden_doc_upload')!
    const text = Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 行 classifier-free guidance`).join('\n')
    const saved = await call('upload', { title: '引理 3 推导', kind: 'derivation', content: text }) as { docId: string; revision: number; topicId: string; lineCount: number }
    expect(saved).toMatchObject({ revision: 1, topicId: 'a', lineCount: 12 })
    expect(upload.output.presentationMeta!({}, saved)).toMatchObject({ deliverable: false, title: '引理 3 推导' })
    expect(upload.output.presentationMeta!({ present: true }, saved)).toMatchObject({
      deliverable: true, deliverableKind: 'note', address: `werden:doc/${saved.docId}`, docId: saved.docId,
    })
    expect(existsSync(join(root, 'working', 'a', saved.docId, 'derivation.md'))).toBe(true)
    expect(ws.workingDocs.get(saved.docId)?.origin).toMatchObject({ sessionId: b.sessionId, presetId: 'werden-math', turn: 8 })

    expect(await call('search', {})).toMatchObject({ mode: 'list', docs: [{ docId: saved.docId }] })
    expect(await call('search', { docId: saved.docId, offset: 5, limit: 3 })).toMatchObject({
      mode: 'read', offset: 5, text: expect.stringContaining('第 5 行'), eof: false, nextOffset: 8,
    })
    expect(await call('search', { query: 'guidance' })).toMatchObject({ mode: 'search', degraded: false, hits: [{ meta: { docId: saved.docId } }] })
    expect(await call('search', { query: '第 12' })).toMatchObject({ mode: 'search', hits: [{ meta: { docId: saved.docId } }] })
  })

  it('rejects ambiguous or unsafe uploads and keeps topic scope', async () => {
    const { call, exec, controller } = session()
    for (const args of [
      { title: 'x' },
      { title: 'x', content: 'a', sourcePath: 'library/a.md' },
      { title: 'x', docId: '00000000-0000-4000-8000-000000000000', content: 'a' },
      { title: 'x', kind: 'note', content: 'a', expectedRevision: 1 },
      { title: 'x', kind: 'state', content: 'a' },
      { title: 'x', kind: 'note', sourcePath: 'library/a.md' },
    ]) {
      await expect(call('upload', args)).rejects.toMatchObject({ code: 'INVALID_ARGS' })
    }
    await expect(call('upload', { title: '状态过长', kind: 'state', content: Array.from({ length: 61 }, (_, i) => `行 ${i}`).join('\n'), scope: 'math:b' }))
      .rejects.toMatchObject({ code: 'STATE_TOO_LONG' })
    await expect(call('upload', { title: '密钥', kind: 'note', content: 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789' }))
      .rejects.toMatchObject({ code: 'SECRET_DETECTED' })
    await expect(call('upload', { title: '密钥', kind: 'note', content: 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789' }))
      .rejects.toMatchObject({ code: 'SECRET_DETECTED' })
    const saved = await call('upload', { title: 'note', kind: 'note', content: 'body' }) as { docId: string }
    expect(ws.workingDocs.get(saved.docId)?.topicId).toBe('a')
    const other = session('werden-math', 'b')
    const tool = other.tools.find(t => t.name === 'werden_doc_search')!
    await expect(tool.execute({ docId: saved.docId }, other.exec)).rejects.toMatchObject({ code: 'DOC_SCOPE_DENIED' })
    controller.abort()
    await expect(call('search', {})).rejects.toMatchObject({ name: 'AbortError' })
    expect(exec.signal.aborted).toBe(true)
  })

  it('manages links, pins, names and archive state with optimistic locking', async () => {
    const { call } = session()
    const object = await ws.createObject('idea', 'a', { title: '构想 A' })
    const saved = await call('upload', { title: '笔记', kind: 'note', content: 'line' }) as { docId: string; revision: number }
    const linked = await call('manage', { action: 'link_object', docId: saved.docId, objectId: object.id, expectedRevision: 1 }) as { revision: number; linkedObjectId: string }
    expect(linked).toMatchObject({ linkedObjectId: object.id, revision: 2 })
    expect(await call('manage', { action: 'pin', docId: saved.docId, expectedRevision: 2 })).toMatchObject({ pinned: true, revision: 3 })
    expect(await call('manage', { action: 'rename', docId: saved.docId, title: '新名字', expectedRevision: 3 })).toMatchObject({ title: '新名字', revision: 4 })
    expect(await call('manage', { action: 'archive', docId: saved.docId, expectedRevision: 4 })).toMatchObject({ state: 'archived', revision: 5 })
    expect(await call('search', {})).toMatchObject({ docs: [] })
    expect(await call('search', { includeArchived: true })).toMatchObject({ docs: [{ docId: saved.docId }] })
    expect(await call('manage', { action: 'restore', docId: saved.docId, expectedRevision: 5 })).toMatchObject({ state: 'active' })
    expect(await call('manage', { action: 'unlink_object', docId: saved.docId, expectedRevision: 6 })).not.toHaveProperty('linkedObjectId')
    await expect(call('manage', { action: 'pin', docId: saved.docId, expectedRevision: 1 })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
    await expect(call('manage', { action: 'link_object', docId: saved.docId, expectedRevision: 7 })).rejects.toMatchObject({ code: 'INVALID_ARGS' })
    expect(isReadOnlyTool('werden_doc_search')).toBe(true)
    expect(isReadOnlyTool('werden_doc_upload')).toBe(false)
  })

  it('renders a bounded catalogue and live STATE, and follows the session toggle', async () => {
    const { b } = session()
    expect(renderWorkingDocsContext(ws.workingDocs, 'b')).toBe('')
    const origin = { sessionId: b.sessionId, presetId: b.presetId }
    const derivation = ws.workingDocs.create({ topicId: 'a', kind: 'derivation', title: '引理 3 的完整推导', text: '## 推导\nstep', origin })
    const state = ws.workingDocs.create({ topicId: 'a', kind: 'state', title: '证明现状', text: '# STATE\n- 引理 1 已证', scope: 'math:board-1', origin })
    ws.workingDocs.update(derivation.docId, 'a', { pinned: true }, derivation.revision)
    const rendered = renderWorkingDocsContext(ws.workingDocs, 'a')
    expect(rendered).toContain('[pinned] [derivation] 「引理 3 的完整推导」')
    expect(rendered).toContain('活跃 STATE（scope=math:board-1，2 行）')
    expect(rendered).toContain('- 引理 1 已证')
    expect(rendered).toContain(state.docId.slice(0, 8))
    const contributor = createWorkingDocsContributor({ ws, store: ws.workingDocs })
    expect(contributor.id).toBe('werden-working-docs')
    expect(contributor.isEnabled(b)).toBe(true)
    ws.setSessionContextOptions(b.sessionId, { workingDocs: false })
    expect(contributor.isEnabled(b)).toBe(false)
    expect(contributor.tools(b).map(t => t.name)).toEqual(['werden_doc_upload', 'werden_doc_search', 'werden_doc_manage'])
    const ideaParent = ws.bindSession({ sessionId: 'parent-idea', presetId: 'werden-ideation', topicId: 'a', title: 'Idea Parent' })
    const expParent = ws.bindSession({ sessionId: 'parent-exp', presetId: 'werden-experiment', topicId: 'a', title: 'Exp Parent' })
    const blindIdeation = ws.bindSession({ sessionId: 'blind-idea-ref', presetId: 'werden-ideation-referee', topicId: 'a', parentSessionId: ideaParent.sessionId, title: 'Blind Idea Ref' })
    const blindAudit = ws.bindSession({ sessionId: 'blind-audit-ref', presetId: 'werden-audit-referee', topicId: 'a', parentSessionId: expParent.sessionId, title: 'Blind Audit Ref' })
    expect(contributor.isEnabled(blindIdeation)).toBe(false)
    expect(contributor.isEnabled(blindAudit)).toBe(false)
  })

  it('grants reviewers only search and keeps subagent presets from writing', () => {
    const reviewer = { id: 'werden-ideation-referee', kind: 'builtin' as const, baseBuiltinId: undefined }
    expect(rolePermitsTool(reviewer, 'werden_doc_search')).toBe(true)
    expect(rolePermitsTool(reviewer, 'werden_doc_upload')).toBe(false)
    expect(rolePermitsTool(reviewer, 'werden_doc_manage')).toBe(false)
    expect(rolePermitsTool({ id: 'werden-math-explorer', kind: 'builtin', baseBuiltinId: undefined }, 'werden_doc_upload')).toBe(false)
    expect(rolePermitsTool({ id: 'werden-math', kind: 'builtin', baseBuiltinId: undefined }, 'werden_doc_upload')).toBe(true)
    expect(rolePermitsTool({ id: 'werden-supervisor', kind: 'builtin', baseBuiltinId: undefined }, 'werden_doc_manage')).toBe(true)
  })
})
