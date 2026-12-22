import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { INTAKE_PRESET, type IntakeFragment, type SourceRecord, type TopicSources } from '@werden-science/dsh-contracts'
import * as workspace from '@werden-science/dsh-workspace'
import { afterEach, expect, it, vi } from 'vitest'
import { createSourceContributor, limitPreview, MAX_READ_TEXT } from '../src/source-tools.ts'

const session: SourceRecord = {
  ref: { id: 'dsh-session-000000001', source: 'dsh', kind: 'session', title: '夜跑与睡眠记录', revision: 'r1', readable: true, updatedAt: 10 },
  locator: 'private/session/locator',
}
const folder: SourceRecord = {
  ref: { id: 'folder-notes-00000001', source: 'folder', kind: 'folder', title: '观测笔记', revision: 'v1', readable: true },
  locator: 'private/folder/path',
}
const fragments: IntakeFragment[] = [
  { id: 'fragment-0001', sourceId: session.ref.id, revision: 'r1', label: '第 2 回合', turnId: '2', role: 'user', text: '晚间热暴露与睡眠恢复是否相关？' },
  { id: 'fragment-0002', sourceId: session.ref.id, revision: 'r1', label: '第 2 回合', turnId: '2', role: 'assistant', text: '建议先比较不同热暴露条件的恢复差异。' },
  { id: 'fragment-0003', sourceId: folder.ref.id, revision: 'v1', label: 'notes.md · 行 2', fileId: 'file-1', line: 2, text: '夜跑人群' },
]
const cleanup = new Set<() => Promise<void>>()
afterEach(async () => { for (const dispose of cleanup) await dispose(); cleanup.clear() })

async function fixture(options: { consent?: boolean; absent?: boolean } = {}) {
  const ctx = new Context(), root = mkdtempSync(join(tmpdir(), 'werden-source-tools-'))
  cleanup.add(async () => { try { await ctx.fiber.dispose() } finally { rmSync(root, { recursive: true, force: true }) } })
  await ctx.plugin(workspace, { dataRoot: root }).await()
  const ws = ctx.werdenWorkspace, store = ws.intake
  ws.upsertTopic({ id: 'topic', slug: 'topic', title: '夜跑与睡眠', phase: 'surveying', updatedAt: 1 })
  if (options.consent !== false) store.setConsent(true)
  store.replaceLinks('topic', 0, [session, folder])
  const preview = vi.fn(async (record: SourceRecord, input: { fileId?: string; cursor?: string }) => ({
    fragments: fragments.filter(item => input.fileId ? item.fileId === input.fileId : true)
      .filter(item => item.sourceId === record.ref.id),
    ...(record.ref.kind === 'folder' && !input.fileId ? { files: [{ id: 'file-1', name: 'notes.md', revision: 'v1', readable: true }] } : {}),
    ...(input.cursor ? {} : { next: 'page-2' }),
    degraded: false, reason: null,
  }))
  const service = {
    picker: () => null, clear: vi.fn(), search: vi.fn(), pick: vi.fn(), resolve: vi.fn(),
    preview, collect: vi.fn(),
  } as unknown as TopicSources
  const contributor = createSourceContributor({ ws, sources: () => options.absent ? undefined : service })
  const binding = { sessionId: 'session-1', topicId: 'topic', presetId: 'werden-supervisor' }
  const tools = new Map<string, ToolDefinition>(contributor.tools(binding).map(tool => [tool.name, tool]))
  const exec = (signal = new AbortController().signal) => ({ agent: { id: 'session-1' }, signal, concludeTurn: vi.fn() } as unknown as ToolRunContext)
  return { ctx, ws, contributor, binding, tools, preview, exec, service }
}

it('reports zero linked sources without claiming that the library is empty', async () => {
  const { ws, contributor, binding } = await fixture()
  ws.intake.replaceLinks('topic', 1, [])
  const summary = contributor.render(binding)
  expect(summary).toContain('0 项')
  expect(summary).toContain('空课题快速启动')
  expect(summary).not.toContain('文献库为空')
})

it('lists only the topic links, reads session turns with provenance and never exposes locators or paths', async () => {
  const f = await fixture()
  expect(f.tools.size).toBe(4)
  expect([...f.tools.keys()]).toEqual(['werden_source_list', 'werden_source_outline', 'werden_source_read', 'werden_source_search'])
  const listed = await f.tools.get('werden_source_list')!.execute({}, f.exec()) as {
    items: { id: string; kind: string; title: string }[]; degraded: boolean
  }
  expect(listed.items.map(item => item.id)).toEqual([session.ref.id, folder.ref.id])
  expect(listed.degraded).toBe(false)
  expect(JSON.stringify(listed)).not.toContain('private/')

  const page = await f.tools.get('werden_source_read')!.execute({ sourceId: session.ref.id }, f.exec()) as {
    fragments: IntakeFragment[]; next?: string; degraded: boolean; reason: string | null; source: { id: string }
  }
  expect(page.source.id).toBe(session.ref.id)
  expect(page.fragments.map(item => [item.role, item.turnId, item.text])).toEqual([
    ['user', '2', '晚间热暴露与睡眠恢复是否相关？'],
    ['assistant', '2', '建议先比较不同热暴露条件的恢复差异。'],
  ])
  expect(page.next).toBe('page-2')
  expect(page.degraded).toBe(false)
  expect(JSON.stringify(page)).not.toContain('private/')

  const inventory = await f.tools.get('werden_source_read')!.execute({ sourceId: folder.ref.id }, f.exec()) as {
    files?: { name: string }[]; fragments: IntakeFragment[]
  }
  expect(inventory.files?.map(file => file.name)).toEqual(['notes.md'])
  expect(inventory.fragments[0]).toMatchObject({ line: 2, fileId: 'file-1' })

  const hits = await f.tools.get('werden_source_search')!.execute({ query: '睡眠' }, f.exec()) as {
    hits: { sourceId: string; label: string; text: string }[]
  }
  expect(hits.hits[0]).toMatchObject({ sourceId: session.ref.id, label: '第 2 回合' })
  expect(hits.hits[0]!.text).toContain('睡眠')

  const context = f.contributor.render(f.binding)
  expect(context).toContain(session.ref.title)
  expect(context).toContain(folder.ref.title)
  expect(context).toContain('werden_source_read')
  expect(context).not.toContain('private/')
  expect(f.contributor.isEnabled({ ...f.binding, presetId: INTAKE_PRESET })).toBe(false)
})

it('refuses unlinked sources, revoked history consent and an absent provider', async () => {
  const f = await fixture()
  await expect(f.tools.get('werden_source_read')!.execute({ sourceId: 'unknown-source-000001' }, f.exec()))
    .rejects.toMatchObject({ code: 'SOURCE_NOT_FOUND' })
  await expect(f.tools.get('werden_source_read')!.execute({ sourceId: '' }, f.exec())).rejects.toMatchObject({ name: 'ToolArgsError' })

  f.ws.intake.setConsent(false)
  await expect(f.tools.get('werden_source_read')!.execute({ sourceId: session.ref.id }, f.exec()))
    .rejects.toMatchObject({ code: 'SOURCE_PERMISSION_REQUIRED' })
  const folderOnly = await f.tools.get('werden_source_read')!.execute({ sourceId: folder.ref.id }, f.exec()) as { fragments: unknown[] }
  expect(folderOnly.fragments).toHaveLength(1)

  const absent = await fixture({ absent: true })
  await expect(absent.tools.get('werden_source_read')!.execute({ sourceId: session.ref.id }, absent.exec()))
    .rejects.toMatchObject({ code: 'PLUGIN_ABSENT' })
})

it('propagates cancellation, keeps the output budget and rejects a mismatched source', async () => {
  const f = await fixture()
  const controller = new AbortController()
  controller.abort()
  await expect(f.tools.get('werden_source_read')!.execute({ sourceId: session.ref.id }, f.exec(controller.signal)))
    .rejects.toMatchObject({ name: 'AbortError' })

  const long = 'x'.repeat(MAX_READ_TEXT + 500)
  const limited = limitPreview({
    fragments: [
      { id: 'a', sourceId: session.ref.id, revision: 'r1', label: '回合', text: long },
      { id: 'c', sourceId: session.ref.id, revision: 'r1', label: '回合', text: '可保留的一段' },
    ],
    degraded: false, reason: null,
  }, session.ref.id)
  expect(limited.fragments.map(item => item.id)).toEqual(['a', 'c'])
  expect(limited.fragments[0]!.text.length).toBeLessThanOrEqual(MAX_READ_TEXT)
  expect(limited.reason).toBe('SOURCE_TRUNCATED')
  expect(() => limitPreview({ fragments: [
    { id: 'd', sourceId: 'other-source-000001', revision: 'r1', label: '回合', text: '越界' },
  ], degraded: false, reason: null }, session.ref.id)).toThrowError(expect.objectContaining({ code: 'SOURCE_CHANGED' }))
})

/** A three-turn session whose provider honours windows, so the layered tools can be asserted. */
const turns = [
  { id: '1', user: '第一回合用户问题', assistant: '第一回合助手回答' },
  { id: '2', user: '第二回合用户问题', assistant: '第二回合助手回答' },
  { id: '3', user: '第三回合用户问题', assistant: '第三回合助手回答' },
]
const rich: IntakeFragment[] = turns.flatMap(turn => [
  { id: `u${turn.id}`, sourceId: session.ref.id, revision: 'r1', label: `第 ${turn.id} 回合`, turnId: turn.id, role: 'user' as const, text: turn.user },
  { id: `a${turn.id}`, sourceId: session.ref.id, revision: 'r1', label: `第 ${turn.id} 回合`, turnId: turn.id, role: 'assistant' as const, text: turn.assistant },
])

async function richFixture(options: { partial?: boolean } = {}) {
  const ctx = new Context(), root = mkdtempSync(join(tmpdir(), 'werden-source-tiers-'))
  cleanup.add(async () => { try { await ctx.fiber.dispose() } finally { rmSync(root, { recursive: true, force: true }) } })
  await ctx.plugin(workspace, { dataRoot: root }).await()
  const ws = ctx.werdenWorkspace
  ws.upsertTopic({ id: 'topic', slug: 'topic', title: '夜跑与睡眠', phase: 'surveying', updatedAt: 1 })
  ws.intake.setConsent(true)
  ws.intake.replaceLinks('topic', 0, [session, folder])
  const preview = vi.fn(async (record: SourceRecord, input: { fileId?: string; cursor?: string; mode?: string; turns?: number; fromTurn?: number; toTurn?: number }) => {
    if (record.ref.kind === 'folder') return input.mode && input.mode !== 'all'
      ? { fragments: [], degraded: true, reason: 'SOURCE_KIND_UNSUPPORTED' }
      : { fragments: [], files: [{ id: 'file-1', name: 'notes.md', revision: 'v1', readable: true }], degraded: false, reason: null }
    const mode = input.mode ?? 'all'
    let rows = rich
    let window: Record<string, unknown> | undefined
    let reason: string | null = null
    if (mode !== 'all') {
      let from = 1, to = 3, clipped = false
      if (mode === 'head') to = Math.min(3, input.turns ?? 1)
      else if (mode === 'tail') from = Math.max(1, 4 - (input.turns ?? 1))
      else { from = input.fromTurn ?? 1; to = input.toTurn ?? 3; clipped = from < 1 || to > 3 }
      from = Math.max(1, from); to = Math.min(3, to)
      rows = rich.filter(part => Number(part.turnId) >= from && Number(part.turnId) <= to)
      window = { mode, from, to, ...(options.partial ? {} : { of: 3 }), partial: !!options.partial }
      if (clipped) reason = 'WINDOW_CLIPPED'
    }
    const start = input.cursor ? Number(input.cursor.slice(1)) : 0
    const items = rows.slice(start, start + 2)
    const at = start + items.length
    return { fragments: items, ...(window ? { window } : {}), ...(at < rows.length ? { next: `p${String(at).padStart(3, '0')}` } : {}),
      degraded: !!reason, reason }
  })
  const service = { picker: () => null, clear: vi.fn(), search: vi.fn(), pick: vi.fn(), resolve: vi.fn(), preview, collect: vi.fn() } as unknown as TopicSources
  const contributor = createSourceContributor({ ws, sources: () => service })
  const binding = { sessionId: 'session-1', topicId: 'topic', presetId: 'werden-supervisor' }
  const tools = new Map<string, ToolDefinition>(contributor.tools(binding).map(tool => [tool.name, tool]))
  const exec = () => ({ agent: { id: 'session-1' }, signal: new AbortController().signal, concludeTurn: vi.fn() } as unknown as ToolRunContext)
  return { tools, preview, exec, ws }
}

it('outlines a session turn by turn with bounded excerpts and a real total', async () => {
  const f = await richFixture()
  const value = await f.tools.get('werden_source_outline')!.execute({ sourceId: session.ref.id }, f.exec()) as {
    turns: { turnId: string; chars: number; parts: number; user?: string; assistant?: string }[]
    window: { mode: string; from: number; to: number; of?: number; partial: boolean }
    next?: string; degraded: boolean; reason: string | null
  }
  expect(value.turns.map(turn => turn.turnId)).toEqual(['1', '2', '3'])
  expect(value.turns[0]).toMatchObject({ user: '第一回合用户问题', assistant: '第一回合助手回答', parts: 2 })
  expect(value.window).toMatchObject({ mode: 'outline', from: 1, to: 3, of: 3, partial: false })
  expect(value.next).toBeUndefined()
  expect(value.degraded).toBe(false)
})

it('reads only the newest turns, reports the window and never claims an absolute total when the head is missing', async () => {
  const f = await richFixture({ partial: true })
  const tail = await f.tools.get('werden_source_read')!.execute({ sourceId: session.ref.id, mode: 'tail', turns: 1 }, f.exec()) as {
    fragments: IntakeFragment[]; window: { mode: string; from: number; to: number; of?: number; partial: boolean }; reason: string | null
  }
  expect(tail.fragments.map(part => part.turnId)).toEqual(['3', '3'])
  expect(tail.window).toMatchObject({ mode: 'tail', from: 3, to: 3, partial: true })
  expect(tail.window.of).toBeUndefined()
  // tail stays correct with a partial head; the provider labels head/range reads as window relative.
  const head = await f.tools.get('werden_source_read')!.execute({ sourceId: session.ref.id, mode: 'head', turns: 2 }, f.exec()) as {
    window: { partial: boolean; of?: number }
  }
  expect(head.window).toMatchObject({ partial: true })
  expect(head.window.of).toBeUndefined()
})

it('clips an out-of-range window honestly and rejects impossible arguments', async () => {
  const f = await richFixture()
  const range = await f.tools.get('werden_source_read')!.execute({ sourceId: session.ref.id, mode: 'range', fromTurn: 2, toTurn: 9, pages: 2 }, f.exec()) as {
    fragments: IntakeFragment[]; window: { from: number; to: number }; degraded: boolean; reason: string | null
  }
  expect(range.fragments.map(part => part.turnId)).toEqual(['2', '2', '3', '3'])
  expect(range.window).toMatchObject({ from: 2, to: 3 })
  expect(range).toMatchObject({ degraded: true, reason: 'WINDOW_CLIPPED' })

  const read = f.tools.get('werden_source_read')!
  await expect(read.execute({ sourceId: session.ref.id, mode: 'range', fromTurn: 2 }, f.exec())).rejects.toMatchObject({ name: 'ToolArgsError' })
  await expect(read.execute({ sourceId: session.ref.id, mode: 'range', fromTurn: 3, toTurn: 1 }, f.exec())).rejects.toMatchObject({ name: 'ToolArgsError' })
  await expect(read.execute({ sourceId: session.ref.id, maxChars: 99_000 }, f.exec())).rejects.toMatchObject({ name: 'ToolArgsError' })
  await expect(read.execute({ sourceId: session.ref.id, mode: 'tail', cursor: 'p002' }, f.exec())).rejects.toMatchObject({ name: 'ToolArgsError' })
})

it('collects several pages in one call and keeps the remaining cursor', async () => {
  const f = await richFixture()
  const value = await f.tools.get('werden_source_read')!.execute({ sourceId: session.ref.id, pages: 2 }, f.exec()) as {
    fragments: IntakeFragment[]; next?: string; budget: { pages: number; pagesRemaining: number; chars: number }
  }
  expect(value.fragments).toHaveLength(4)
  expect(value.next).toBe('p004')
  expect(value.budget.pages).toBe(2)
  // Default call shape stays as it was: no window and no budget key.
  const plain = await f.tools.get('werden_source_read')!.execute({ sourceId: session.ref.id }, f.exec()) as Record<string, unknown>
  expect(plain.window).toBeUndefined()
  expect(plain.budget).toBeUndefined()
})

it('refuses windowed reads of a folder instead of silently ignoring the window', async () => {
  const f = await richFixture()
  const value = await f.tools.get('werden_source_read')!.execute({ sourceId: folder.ref.id, mode: 'range', fromTurn: 1, toTurn: 2 }, f.exec()) as {
    fragments: unknown[]; degraded: boolean; reason: string | null
  }
  expect(value.fragments).toEqual([])
  expect(value).toMatchObject({ degraded: true, reason: 'SOURCE_KIND_UNSUPPORTED' })
  const outline = await f.tools.get('werden_source_outline')!.execute({ sourceId: folder.ref.id }, f.exec()) as { reason: string | null; turns: unknown[] }
  expect(outline).toMatchObject({ reason: 'SOURCE_KIND_UNSUPPORTED', turns: [] })
})

it('returns the folder inventory instead of session fragments for a folder source', async () => {
  const f = await richFixture()
  const value = await f.tools.get('werden_source_read')!.execute({ sourceId: folder.ref.id }, f.exec()) as {
    files?: { name: string }[]; fragments: unknown[]
  }
  expect(value.files?.map(file => file.name)).toEqual(['notes.md'])
  expect(value.fragments).toEqual([])
})
