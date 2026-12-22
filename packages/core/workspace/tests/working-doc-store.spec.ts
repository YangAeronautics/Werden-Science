import { existsSync, linkSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import * as workspace from '../src/index.ts'
import { WORKING_DOC_TEXT_LIMIT } from '../src/working-doc-store.ts'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => { while (cleanup.length) await cleanup.pop()!() })

async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'werden-working-docs-'))
  const ctx = new Context()
  const fiber = ctx.plugin(workspace, { dataRoot: root })
  await fiber.await()
  cleanup.push(() => rmSync(root, { recursive: true, force: true }))
  cleanup.push(async () => { await fiber.dispose() })
  const ws = ctx.werdenWorkspace
  ws.upsertTopic({ id: 't1', slug: 'diffusion', title: '扩散模型', phase: 'surveying', updatedAt: 0 })
  ws.upsertTopic({ id: 't2', slug: 'robotics', title: '机器人', phase: 'surveying', updatedAt: 0 })
  const origin = { sessionId: 's1', presetId: 'werden-math', turn: 3 }
  return { root, ctx, fiber, ws, origin }
}

describe('WorkingDocStore', () => {
  it('creates, reads page-wise, lists pinned first and searches within the topic', async () => {
    const { root, ws, origin } = await setup()
    const store = ws.workingDocs
    const text = Array.from({ length: 30 }, (_, i) => `第 ${i + 1} 行 classifier-free guidance fidelity`).join('\n')
    const doc = store.create({ topicId: 't1', kind: 'derivation', title: '引理 3 推导', text, origin })
    expect(doc).toMatchObject({ kind: 'derivation', revision: 1, state: 'active', pinned: false, lineCount: 30 })
    expect(readFileSync(join(root, 'working', 't1', doc.docId, 'derivation.md'), 'utf8')).toBe(text)

    const page = store.read(doc.docId, 't1', { offset: 11, limit: 5 })
    expect(page.text.split('\n')).toHaveLength(5)
    expect(page.text.startsWith('第 11 行')).toBe(true)
    expect(page.eof).toBe(false)
    expect(page.nextOffset).toBe(16)
    expect(store.read(doc.docId, 't1', { offset: 30, limit: 5 }).eof).toBe(true)

    const other = store.create({ topicId: 't1', kind: 'note', title: '比对草表', text: '材料 A 与材料 B 的差异', origin })
    store.update(other.docId, 't1', { pinned: true }, other.revision)
    expect(store.list({ topicId: 't1' }).map(item => item.docId)).toEqual([other.docId, doc.docId])

    const fts = store.search({ topicId: 't1', query: 'guidance' })
    expect(fts.degraded).toBe(false)
    expect(fts.hits.map(hit => hit.meta.docId)).toEqual([doc.docId])
    expect(fts.hits[0]!.excerpt).toContain('guidance')

    const substring = store.search({ topicId: 't1', query: '差异' })
    expect(substring.degraded).toBe(false)
    expect(substring.hits.map(hit => hit.meta.docId)).toEqual([other.docId])
    expect(store.search({ topicId: 't2', query: 'guidance' }).hits).toEqual([])
  })

  it('keeps one active STATE per scope and rejects over-long sheets', async () => {
    const { ws, origin } = await setup()
    const store = ws.workingDocs
    const first = store.create({ topicId: 't1', kind: 'state', title: '证明现状', text: '# STATE\n- 已证引理 1\n- 待证引理 2', scope: 'math:board-1', origin })
    const second = store.create({ topicId: 't1', kind: 'state', title: '证明现状', text: '# STATE\n- 已证引理 1、2', scope: 'math:board-1', origin })
    expect(store.get(first.docId)?.state).toBe('archived')
    expect(store.get(second.docId)?.state).toBe('active')
    expect(store.list({ topicId: 't1' }).map(item => item.docId)).toEqual([second.docId])
    expect(store.list({ topicId: 't1', includeArchived: true })).toHaveLength(2)
    expect(() => store.create({ topicId: 't1', kind: 'state', title: '超长', text: Array.from({ length: 61 }, (_, i) => `行 ${i}`).join('\n'), scope: 'math:board-1', origin }))
      .toThrow(expect.objectContaining({ code: 'STATE_TOO_LONG' }))
    expect(() => store.create({ topicId: 't1', kind: 'state', title: '缺 scope', text: 'x', origin }))
      .toThrow(expect.objectContaining({ code: 'INVALID_ARGS' }))
  })

  it('enforces topics, revisions, secrets, links and size limits', async () => {
    const { ws, origin } = await setup()
    const store = ws.workingDocs
    const doc = store.create({ topicId: 't1', kind: 'log', title: '排错日志', text: 'run 1 failed: OOM', origin })
    expect(() => store.read(doc.docId, 't2')).toThrow(expect.objectContaining({ code: 'DOC_SCOPE_DENIED' }))
    expect(() => store.read('00000000-0000-4000-8000-000000000000', 't1')).toThrow(expect.objectContaining({ code: 'DOC_NOT_FOUND' }))
    expect(() => store.update(doc.docId, 't1', { title: '新标题' }, doc.revision + 1)).toThrow(expect.objectContaining({ code: 'VERSION_CONFLICT' }))
    expect(() => store.create({ topicId: 't1', kind: 'note', title: '凭据', text: 'api_key=sk-abcdefghijklmnopqrstuvwxyz123456', origin }))
      .toThrow(expect.objectContaining({ code: 'SECRET_DETECTED' }))
    expect(() => store.create({ topicId: 't1', kind: 'note', title: 'x'.repeat(161), text: 'body', origin }))
      .toThrow(expect.objectContaining({ code: 'INVALID_ARGS' }))
    expect(() => store.create({ topicId: 't1', kind: 'note', title: '过大', text: 'x'.repeat(WORKING_DOC_TEXT_LIMIT + 1), origin }))
      .toThrow(expect.objectContaining({ code: 'DOC_TOO_LARGE' }))

    const object = await ws.createObject('idea', 't1', { title: '构想 A' })
    const linked = store.update(doc.docId, 't1', { linkedObjectId: object.id }, doc.revision)
    expect(linked.linkedObjectId).toBe(object.id)
    expect(() => store.update(doc.docId, 't2', { linkedObjectId: object.id }, linked.revision)).toThrow(expect.objectContaining({ code: 'DOC_SCOPE_DENIED' }))
    expect(() => store.update(doc.docId, 't1', { linkedObjectId: '00000000-0000-4000-8000-000000000000' }, linked.revision)).toThrow(expect.objectContaining({ code: 'OBJECT_NOT_FOUND' }))
    const unlinked = store.update(doc.docId, 't1', { linkedObjectId: null }, linked.revision)
    expect(unlinked.linkedObjectId).toBeUndefined()
  })

  it('registers data-root files by copy and rejects links and traversal', async () => {
    const { root, ws, origin } = await setup()
    const store = ws.workingDocs
    const sourceDir = join(root, 'library', 'sources')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(sourceDir, { recursive: true })
    writeFileSync(join(sourceDir, 'figure.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]))
    const doc = store.registerFile({ topicId: 't1', sourcePath: 'library/sources/figure.png', title: '结果图', origin })
    expect(doc).toMatchObject({ kind: 'file', title: '结果图', filename: 'figure.png', state: 'active' })
    expect(store.readBytes(doc.docId, 't1')).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]))
    expect(existsSync(join(root, 'working', 't1', doc.docId, 'figure.png'))).toBe(true)
    expect(() => store.registerFile({ topicId: 't1', sourcePath: '../outside.txt', title: '越界', origin })).toThrow(expect.objectContaining({ code: 'INVALID_NAME' }))

    writeFileSync(join(sourceDir, 'linked.png'), 'bytes')
    // Windows supports an unprivileged directory junction. Exercise a real linked
    // component there; Unix also covers a link directly at the file leaf.
    const linkedSource = process.platform === 'win32' ? 'library/alias/figure.png' : 'library/sources/symlink.png'
    if (process.platform === 'win32') symlinkSync(sourceDir, join(root, 'library', 'alias'), 'junction')
    else symlinkSync(join(sourceDir, 'figure.png'), join(sourceDir, 'symlink.png'))
    expect(() => store.registerFile({ topicId: 't1', sourcePath: linkedSource, title: '链接', origin })).toThrow(expect.objectContaining({ code: 'SOURCE_LINK' }))
    linkSync(join(sourceDir, 'linked.png'), join(sourceDir, 'hardlink.png'))
    expect(() => store.registerFile({ topicId: 't1', sourcePath: 'library/sources/hardlink.png', title: '硬链接', origin })).toThrow(expect.objectContaining({ code: 'SOURCE_LINK' }))
    expect(() => store.registerFile({ topicId: 't1', sourcePath: 'library/sources/missing.png', title: '缺失', origin })).toThrow(expect.objectContaining({ code: 'SOURCE_NOT_FOUND' }))
  })

  it('resolves unambiguous 8-char docId prefixes with optional ellipsis within topic scope', async () => {
    const { ws, origin } = await setup()
    const doc = ws.workingDocs.create({ topicId: 't1', kind: 'note', title: '前缀检索测试', text: 'line 1\nline 2', origin })
    expect(ws.workingDocs.require(doc.docId.slice(0, 8), 't1').docId).toBe(doc.docId)
    expect(ws.workingDocs.require(`${doc.docId.slice(0, 8)}…`, 't1').docId).toBe(doc.docId)
    expect(() => ws.workingDocs.require(doc.docId.slice(0, 8), 't2')).toThrow(expect.objectContaining({ code: 'DOC_NOT_FOUND' }))
  })

  it('disposes without leaving the service or store reachable', async () => {
    const { ctx, fiber, ws } = await setup()
    expect(ws.workingDocs).toBeDefined()
    await fiber.dispose()
    expect(ctx.get('werdenWorkspace')).toBeUndefined()
  })
})
