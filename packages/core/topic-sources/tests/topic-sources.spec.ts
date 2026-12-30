import { link, mkdir, mkdtemp, readFile, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, FiberState } from '@deepseek-ai/cordis'
import type { SourceRecord, TopicSources } from '@werden-science/dsh-contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as plugin from '../src/index.ts'
import type { Picker } from '../src/picker.ts'

// No test can fall back to a real account's history roots (even for 'all').
vi.mock('node:os', async original => ({ ...await original<typeof import('node:os')>(), homedir: () => home }))
let home: string, folder: string, dsh: string, workspace: string, ctx: Context
const signal = new AbortController().signal
const denied = { code: 'SOURCE_PERMISSION_REQUIRED' }
const changed = { code: 'SOURCE_CHANGED' }
const opaque = /^[A-Za-z0-9_-]{20,96}$/
const stamp = Date.UTC(2026, 6, 3)
const summary = (sessionId: string) => ({
  sessionId, updatedAt: stamp, blank: false, cwd: 'C:\\not-public\\Science', projections: { values: { title: '公开标题' } },
})
const text = (value: string) => ({ type: 'text', text: value })
const event = (seq: number, type: string, data: unknown) => ({ type: 'event', event: { seq, type, data, surfaceOp: 'append' } })
const user = (seq: number, value: string) => event(seq, 'user/message', { source: { kind: 'user' }, content: [text(value)] })
function host() {
  const data = { cursor: 10, items: [
    summary('ordinary'), summary('internal'), summary('archived'), summary('bound'),
    { ...summary('child'), origin: 'subagent' }, { ...summary('fork'), parentSessionId: 'bound' },
  ] }
  const list = vi.fn(async () => ({ items: data.items }))
  const events = vi.fn(async (request: { beforeSeq?: number; maxMessages: number }) => {
    if (request.maxMessages === 1) return { records: [], cursor: data.cursor, hasMore: true }
    if (request.beforeSeq !== undefined) return { cursor: data.cursor, hasMore: false, records: [
      user(1, '第一段'), event(2, 'assistant/message', { message: { content: [text('正文关键词'), { type: 'reasoning', text: 'omit' }] } }),
      event(3, 'turn/end', { turn: 1 }),
      event(4, 'assistant/message', { message: { content: [text('omit')] } }),
    ] }
    return { cursor: data.cursor, hasMore: true, records: [
      event(5, 'developer/message', { content: [text('omit')] }), user(6, '第二段\npassword: omit'),
      event(7, 'assistant/message', { message: { content: [text('答复'), { ...text('omit'), hidden: true }, { type: 'tool-call', text: 'omit' }] } }),
      event(8, 'user/message', { source: { kind: 'agent-message' }, content: [text('omit')] }),
      event(9, 'tool/result', { content: [text('omit')] }), event(10, 'assistant/message', { message: { content: [text('末尾')] } }),
    ] }
  })
  return { data, list, events }
}

async function setup(options: { host?: ReturnType<typeof host>; picker?: Picker; noHome?: boolean } = {}) {
  const flags = { consent: false, managed: new Set(['archived', 'bound']), records: new Map<string, SourceRecord>() }
  const ws = {
    dataRoot: workspace,
    getBinding: (id: string, archived: boolean) => archived && flags.managed.has(id) ? { sessionId: id } : undefined,
    intake: {
      consent: () => flags.consent, isInternal: (id: string) => id === 'internal', record: (id: string) => flags.records.get(id),
      contains: (row: SourceRecord) => JSON.stringify(flags.records.get(row.ref.id)) === JSON.stringify(row),
    },
  }
  ctx.provide('werdenWorkspace', ws as never)
  if (!options.noHome) ctx.provide('dshHomePath' as never, (() => dsh) as never)
  if (options.picker) ctx.provide('directoryPicker' as never, { capability: () => options.picker } as never)
  if (options.host) ctx.provide('sessionController' as never, options.host as never)
  const fiber = ctx.plugin(plugin)
  await fiber.await()
  expect(fiber.state).toBe(FiberState.ACTIVE)
  const service = ctx.werdenTopicSources
  return { service, flags, fiber }
}

async function select(s: TopicSources) {
  const picked = await s.pick({}, signal)
  expect(picked.folder?.id).toMatch(opaque)
  expect(JSON.stringify(picked)).not.toContain(JSON.stringify(home).slice(1, -1))
  return s.resolve(picked.folder!.id, signal)
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'werden-selection-'))
  folder = join(home, 'chosen')
  dsh = join(home, 'host-root')
  workspace = join(home, 'managed-root')
  await Promise.all([folder, dsh, workspace].map(path => mkdir(path)))
  ctx = new Context()
})
afterEach(async () => {
  await ctx.fiber.dispose()
  await rm(home, { recursive: true, force: true })
})

describe('read-only topic sources', () => {
  it('checks consent before every session access; pins DSH pages and excludes managed, internal, and nonhuman entries', async () => {
    const controller = host()
    const { service, flags } = await setup({ host: controller })
    await expect(service.search({}, signal)).rejects.toMatchObject(denied)
    expect(controller.list).not.toHaveBeenCalled()
    flags.consent = true
    const catalog = await service.search({ source: 'dsh', query: 'science' }, signal)
    expect(catalog.sources).toHaveLength(41)
    expect(catalog.items).toHaveLength(1)
    expect(catalog.items[0]).toMatchObject({ title: '公开标题', directory: 'Science', updatedAt: stamp })
    expect(JSON.stringify(catalog)).not.toMatch(/not-public|ordinary|internal|末尾/)
    expect(controller.events).not.toHaveBeenCalled()
    expect((await service.search({ source: 'dsh', query: '2026-07-03' }, signal)).items).toHaveLength(1)
    expect((await service.search({ source: 'dsh', query: '正文关键词' }, signal)).items).toHaveLength(0)
    expect((await service.search({ source: 'dsh', query: '正文关键词', fullText: true }, signal)).items).toHaveLength(1)
    const record = await service.resolve(catalog.items[0]!.id, signal)
    const result = await service.preview(record, {}, signal)
    expect(result.fragments.map(f => f.text)).toEqual(['第一段', '正文关键词', '第二段\n[已隐去]', '答复', '末尾'])
    expect(result.fragments.map(f => f.turnId)).toEqual(['1', '1', '2', '2', '2'])
    expect(JSON.stringify(result)).not.toMatch(/omit|ordinary/)
    expect(controller.events).toHaveBeenLastCalledWith({
      address: { kind: 'session', sessionId: 'ordinary' }, throughSeq: 10, beforeSeq: 5, maxMessages: 100,
    }, expect.any(AbortSignal))
    const last = result.fragments.at(-1)!
    expect((await service.preview(record, { fragmentId: last.id }, signal)).fragments[0]).toEqual(last)
    expect((await service.collect([record], [], signal)).fragments).toEqual(result.fragments)
    await expect(service.preview(record, { fragmentId: 'other' }, signal)).rejects.toMatchObject(changed)
    flags.consent = false
    for (const p of [service.resolve(record.ref.id, signal), service.preview(record, {}, signal), service.collect([record], [], signal)]) {
      await expect(p).rejects.toMatchObject(denied)
    }
  })

  it('rechecks DSH visibility, ownership and actual event cut even when last prompt time is unchanged', async () => {
    const controller = host()
    const { service, flags } = await setup({ host: controller })
    flags.consent = true
    const id = (await service.search({ source: 'dsh' }, signal)).items[0]!.id
    const row = await service.resolve(id, signal)
    controller.events.mockClear()
    flags.managed.add('ordinary')
    await expect(service.collect([row], [], signal)).rejects.toMatchObject(denied)
    flags.managed.clear()
    const items = controller.data.items
    controller.data.items = []
    await expect(service.preview(row, {}, signal)).rejects.toMatchObject(denied)
    expect(controller.events).not.toHaveBeenCalled()
    controller.data.items = items
    controller.data.cursor++
    await expect(service.collect([row], [], signal)).rejects.toMatchObject(changed)
    await expect(service.resolve(id, signal)).rejects.toMatchObject(changed)
    const fresh = await service.search({ source: 'dsh', refresh: true }, signal)
    await expect(service.resolve(id, signal)).rejects.toMatchObject(changed)
    expect((await service.resolve(id, signal, fresh.tickets![id])).ref.revision).not.toEqual(row.ref.revision)
  })

  it('keeps the previewed selection frozen across searches; late, wrong, expired or revoked tickets never fall back to an id', async () => {
    const controller = host()
    controller.data.items.push(summary('other'))
    const { service, flags } = await setup({ host: controller })
    flags.consent = true
    const first = await service.search({ source: 'dsh' }, signal)
    const [id, other] = first.items.map(item => item.id)
    const ticket = first.tickets![id!]!
    expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/)
    await expect(service.resolve(other!, signal, ticket)).rejects.toMatchObject(denied)
    await expect(service.resolve(id!, signal, 'fake'.repeat(11))).rejects.toMatchObject(denied)
    expect(controller.events).not.toHaveBeenCalled()
    const pinned = await service.resolve(id!, signal, ticket)
    expect((await service.preview(pinned, {}, signal)).fragments.length).toBeGreaterThan(0)
    controller.data.cursor++
    const second = await service.search({ source: 'dsh' }, signal)
    const next = second.tickets![id!]!
    expect(next).not.toEqual(ticket)
    await expect(service.resolve(id!, signal, ticket)).rejects.toMatchObject(changed)
    const updated = await service.resolve(id!, signal, next)
    expect(updated.ref.id).toBe(id)
    expect(updated.ref.revision).not.toBe(pinned.ref.revision)
    await expect(service.resolve(id!, signal, ticket)).rejects.toMatchObject(changed)
    flags.records.set(id!, updated)
    flags.consent = false
    await expect(service.resolve(id!, signal, next)).rejects.toMatchObject(denied)
    flags.consent = true
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60_000)
    try { await expect(service.resolve(id!, signal, next)).rejects.toMatchObject(denied) } finally { clock.mockRestore() }
    const again = await service.search({ source: 'dsh' }, signal)
    service.clear()
    await expect(service.resolve(id!, signal, again.tickets![id!])).rejects.toMatchObject(denied)
    expect(await service.resolve(id!, signal)).toEqual(updated)
  })

  it('does not let concurrent first resolves overwrite a previously settled cut', async () => {
    const controller = host()
    const { service, flags } = await setup({ host: controller })
    flags.consent = true
    const page = await service.search({ source: 'dsh' }, signal)
    const id = page.items[0]!.id, ticket = page.tickets![id]!
    const started = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
    controller.events.mockImplementationOnce(async () => {
      started.resolve()
      await resume.promise
      return { cursor: 9, records: [], hasMore: false }
    })
    const slow = service.resolve(id, signal, ticket)
    await started.promise
    const fast = await service.resolve(id, signal, ticket)
    resume.resolve()
    await expect(slow).rejects.toMatchObject(changed)
    expect(await service.resolve(id, signal, ticket)).toEqual(fast)
  })

  it('drops a late DSH reply after consent is withdrawn and rechecks managed status after asynchronous I/O', async () => {
    const controller = host()
    const { service, flags } = await setup({ host: controller })
    flags.consent = true
    const result = await service.search({ source: 'dsh' }, signal)
    const row = await service.resolve(result.items[0]!.id, signal)
    controller.events.mockImplementationOnce(async () => {
      flags.consent = false
      return { cursor: 10, hasMore: false, records: [user(1, 'late')] }
    })
    await expect(service.preview(row, {}, signal)).rejects.toMatchObject(denied)
    flags.consent = true
    controller.events.mockImplementationOnce(async () => {
      flags.managed.add('ordinary')
      return { cursor: 10, hasMore: false, records: [user(1, 'late')] }
    })
    await expect(service.collect([row], [], signal)).rejects.toMatchObject(denied)
  })

  it('loads a synthetic home, degrades unavailable services, and never treats arbitrary input as a path', async () => {
    const { service, flags } = await setup()
    flags.consent = true
    const d = join(home, '.claude', 'projects', 'work')
    await mkdir(d, { recursive: true })
    const file = join(d, '12345678-1234-1234-1234-123456789abc.jsonl')
    await writeFile(file, JSON.stringify({ type: 'user', message: { role: 'user', content: '合成课题' } }) + '\n')
    const result = await service.search({ source: 'all' }, signal)
    expect(result.degraded).toBe(true)
    expect(result.sources.find(s => s.id === 'dsh')).toMatchObject({ state: 'degraded', reason: 'SOURCE_UNAVAILABLE' })
    expect(result.sources.find(s => s.id === 'agy')).toMatchObject({ state: 'unsupported', reason: 'PRIVATE_LOG_UNSUPPORTED' })
    expect(result.items).toHaveLength(1)
    const row = await service.resolve(result.items[0]!.id, signal)
    expect((await service.preview(row, {}, signal)).fragments[0]?.text).toBe('合成课题')
    await expect(service.resolve(file, signal)).rejects.toMatchObject(denied)
    await expect(service.search({ source: '../dsh' }, signal)).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE' })
    expect(service.picker()).toBeNull()
    await expect(service.pick({}, signal)).rejects.toMatchObject({ code: 'PICKER_UNAVAILABLE' })
    await writeFile(file, '{}')
    await expect(service.preview(row, {}, signal)).rejects.toMatchObject(changed)
    const fresh = await service.search({ source: 'claude', refresh: true }, signal)
    expect(fresh.items[0]).not.toHaveProperty('locator')
    expect(fresh.items[0]?.readable).toBe(false)
    expect(await service.resolve(row.ref.id, signal)).toEqual(row)
    const revised = await service.resolve(row.ref.id, signal, fresh.tickets![row.ref.id])
    expect(revised.ref.revision).not.toBe(row.ref.revision)
  })

  it('uses the same credential filtering before matching, labeling, returning previews or preparing model fragments', async () => {
    const controller = host()
    const key = 'AWS_SECRET_ACCESS_KEY=synthetic-never-emit'
    const body = `研究背景\n${key}\n"secretAccessKey":"synthetic-never-emit"\nSESSION_ID: synthetic-never-emit\nhttps://test:synthetic-never-emit@example.test\n研究问题`
    controller.data.items[0]!.projections.values.title = `标题 ${key}`
    controller.events.mockImplementation(async () => ({
      cursor: 10, hasMore: false, records: [user(1, body), event(2, 'assistant/message', { message: { content: [text(key)] } })],
    }))
    const { service, flags } = await setup({ host: controller, picker: { kind: 'native', pick: async () => folder } })
    flags.consent = true
    const d = join(home, '.claude', 'projects', 'demo')
    await mkdir(d, { recursive: true })
    await writeFile(join(d, '12345678-1234-1234-1234-123456789abc.jsonl'), [
      JSON.stringify({ type: 'custom-title', customTitle: `标题 ${key}` }),
      JSON.stringify({ type: 'user', message: { role: 'user', content: body } }),
    ].join('\n'))
    await writeFile(join(folder, 'notes.md'), body)
    const records = [await select(service)]
    for (const source of ['dsh', 'claude']) {
      const result = await service.search({ source }, signal)
      expect(result.items[0]!.title).toBe('标题 [已隐去]')
      expect((await service.search({ source, fullText: true, query: 'synthetic-never-emit' }, signal)).items).toEqual([])
      records.push(await service.resolve(result.items[0]!.id, signal))
    }
    for (const record of records) {
      const input = record.ref.kind === 'folder' ? { fileId: (await service.preview(record, {}, signal)).files![0]!.id } : {}
      const preview = await service.preview(record, input, signal)
      expect(JSON.stringify(preview)).toContain('研究问题')
      expect(JSON.stringify(preview)).not.toContain('synthetic-never-emit')
    }
    const prepared = await service.collect(records, [], signal)
    expect(new Set(prepared.fragments.map(f => f.sourceId)).size).toBe(3)
    expect(JSON.stringify(prepared)).not.toContain('synthetic-never-emit')
  })

  it('paginates metadata deterministically and binds cursors to query and revision', async () => {
    const controller = host()
    controller.data.items = Array.from({ length: 75 }, (_, i) => summary(`session-${i}`))
    const { service, flags } = await setup({ host: controller })
    flags.consent = true
    const first = await service.search({ source: 'dsh' }, signal)
    expect(first.items).toHaveLength(60)
    expect(first.next).toMatch(opaque)
    const second = await service.search({ source: 'dsh', cursor: first.next! }, signal)
    expect(second.items).toHaveLength(15)
    expect(new Set([...first.items, ...second.items].map(r => r.id)).size).toBe(75)
    await expect(service.search({ source: 'dsh', cursor: first.next!, query: 'x' }, signal)).rejects.toMatchObject({ code: 'INVALID_CURSOR' })
  })

  it('aborts an in-flight provider, permits fresh scans after clear and never revives a disposed fiber', async () => {
    const controller = host()
    const { service, flags, fiber } = await setup({ host: controller })
    flags.consent = true
    const abort = new AbortController()
    abort.abort()
    await expect(service.search({}, abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
    controller.list.mockImplementationOnce(() => new Promise<never>(() => {}))
    const active = service.search({ source: 'dsh' }, signal)
    service.clear()
    await expect(active).rejects.toMatchObject({ name: 'AbortError' })
    const row = (await service.search({ source: 'dsh' }, signal)).items[0]!
    service.clear()
    await expect(service.resolve(row.id, signal)).rejects.toMatchObject(denied)
    await fiber.dispose()
    expect(ctx.get('werdenTopicSources')).toBeUndefined()
    await expect(service.search({ source: 'dsh' }, signal)).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE' })
  })
})

// Plain ASCII PDF, generated in memory. No external URLs, fixtures, fonts or host documents.
function fixturePdf(content: string) {
  const stream = content ? `BT /F1 10 Tf 20 80 Td (${content}) Tj ET` : ''
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const offset = pdf.length
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
    return `${String(offset).padStart(10, '0')} 00000 n \n`
  })
  return `${pdf}xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`
}

const native = (path: string | null): Picker => ({ kind: 'native', pick: async () => path })

describe('host-selected folders', () => {
  it('native selection is independent of history consent; preview and collection share opaque line references and exclusions', async () => {
    const { service, flags } = await setup({ picker: native(folder) })
    expect(service.picker()).toBe('native')
    const md = join(folder, 'note.md')
    const data = '研究方向\r\n\r\n夜间热暴露\npassword: omit\n-----BEGIN PRIVATE KEY-----\nomit\n-----END PRIVATE KEY-----\n恢复'
    await writeFile(md, data)
    await mkdir(join(folder, 'table'))
    await writeFile(join(folder, 'table', 'obs.csv'), 'day,count\n1,34')
    const record = await select(service)
    const { files, fragments } = await service.preview(record, {}, signal)
    expect(fragments).toEqual([])
    expect(files?.map(f => f.name)).toEqual(['note.md', 'table/obs.csv'])
    const fileId = files![0]!.id
    const table = files![1]!.id
    const visible = await service.preview(record, { fileId }, signal)
    expect(visible.fragments.map(f => f.line)).toEqual([1, 3, 4, 8])
    expect(visible.fragments[1]).toMatchObject({ text: '夜间热暴露', sourceId: record.ref.id, fileId, revision: files![0]!.revision })
    expect(JSON.stringify(visible)).not.toContain('omit')
    const from = await service.preview(record, { fileId, fragmentId: visible.fragments[1]!.id }, signal)
    expect(from.fragments[0]).toEqual(visible.fragments[1])
    await expect(service.preview(record, { fileId: table, fragmentId: visible.fragments[1]!.id }, signal)).rejects.toMatchObject(changed)
    expect((await service.collect([record], [table], signal)).fragments).toEqual(visible.fragments)
    expect((await service.collect([record], [fileId, table], signal)).fragments).toHaveLength(0)
    await expect(service.preview(record, { fileId: '../note.md' }, signal)).rejects.toMatchObject(changed)
    await expect(service.preview({ ...record, locator: dsh }, {}, signal)).rejects.toMatchObject(denied)
    expect(await readFile(md, 'utf8')).toBe(data)
    service.clear()
    await expect(service.resolve(record.ref.id, signal)).rejects.toMatchObject(denied)
    await expect(service.preview(record, {}, signal)).rejects.toMatchObject(denied)
    flags.records.set(record.ref.id, record)
    expect((await service.preview(record, { fileId }, signal)).fragments).toEqual(visible.fragments)
    expect(await service.resolve(record.ref.id, signal)).toEqual(record)
    flags.records.clear()
    await expect(service.preview(record, { fileId }, signal)).rejects.toMatchObject(denied)
  })

  it('mints short-lived browse choices only for host-listed real directories, refuses traversal, hiding and re-targeting', async () => {
    await mkdir(join(home, '.hidden'))
    await symlink(workspace, join(home, 'linked'), 'junction')
    await writeFile(join(folder, 'one.txt'), 'hello')
    const list = vi.fn(async (path = home) => ({
      home, path, truncated: false, crumbs: [{ hidden: false, path: home }],
      entries: path === home ? [folder, workspace, dsh, join(home, 'linked'), join(home, '.hidden')].map(path => ({ path, hidden: false })) : [],
    }))
    const { service } = await setup({ picker: { kind: 'browse', list } })
    expect(service.picker()).toBe('browse')
    const root = await service.pick({}, signal)
    expect(root.entries).toHaveLength(1)
    expect(root.entries![0]!.name).toBe('chosen')
    const token = root.entries![0]!.token
    expect(token).toMatch(opaque)
    expect(JSON.stringify(root)).not.toMatch(/linked|hidden|managed-root|host-root|AppData/)
    await expect(service.pick({ token: folder }, signal)).rejects.toMatchObject(denied)
    await expect(service.pick({ confirm: true }, signal)).rejects.toMatchObject(denied)
    await expect(service.pick({ token: root.current!.token, confirm: true }, signal)).rejects.toMatchObject({ code: 'SOURCE_FORBIDDEN' })
    expect(list).toHaveBeenCalledTimes(1)
    const next = await service.pick({ token }, signal)
    const selection = await service.pick({ token: next.current!.token, confirm: true }, signal)
    expect(selection).toMatchObject({ kind: 'browse', folder: { title: 'chosen', readable: true } })
    await rename(folder, join(home, 'old'))
    await mkdir(folder)
    await expect(service.pick({ token, confirm: true }, signal)).rejects.toMatchObject(changed)
    service.clear()
    await expect(service.pick({ token }, signal)).rejects.toMatchObject(denied)
  })

  it('blocks protected roots, linked content and non-file entries; distinguishes change, offline and explicit reselection', async () => {
    let selected: string | null = null
    const { service } = await setup({ picker: { kind: 'native', pick: async () => selected } })
    expect((await service.pick({}, signal)).kind).toBe('cancelled')
    const nested = join(workspace, 'nested')
    await mkdir(nested)
    const linked = join(home, 'alias')
    await symlink(nested, linked, 'junction')
    for (const p of [home, dsh, workspace, nested, linked, join(home, '.dsh'), join(home, 'WerdenScience'), '../bad', `${folder}/../chosen`]) {
      selected = p
      await expect(service.pick({}, signal)).rejects.toMatchObject({ code: 'SOURCE_FORBIDDEN' })
    }
    selected = folder
    const file = join(folder, 'ok.txt')
    await writeFile(file, 'version 1')
    await writeFile(join(dsh, 'secret.txt'), 'off-limits')
    await symlink(dsh, join(folder, 'directory-link'), 'junction')
    await link(join(dsh, 'secret.txt'), join(folder, 'attack.txt'))
    for (const name of ['.env', '.git', 'credentials.md', 'secrets.txt', 'auth.csv', 'private-key.txt']) {
      await writeFile(join(folder, name), 'off-limits')
    }
    const before = await select(service)
    const view = await service.preview(before, {}, signal)
    expect(view.files?.map(r => r.name)).toEqual(['ok.txt'])
    expect(view.degraded).toBe(true)
    const id = view.files![0]!.id
    await rename(file, join(home, 'moved'))
    await writeFile(file, 'version 2')
    await expect(service.preview(before, { fileId: id }, signal)).rejects.toMatchObject(changed)
    await expect(service.collect([before], [], signal)).rejects.toMatchObject(changed)
    const after = await select(service)
    expect(after.ref.id).toBe(before.ref.id)
    expect(after.ref.revision).not.toBe(before.ref.revision)
    expect((await service.collect([after], [], signal)).fragments.map(f => f.text)).toEqual(['version 2'])
    await rename(folder, join(home, 'relocated'))
    await expect(service.preview(after, {}, signal)).rejects.toMatchObject({ code: 'SOURCE_OFFLINE' })
  })

  it('reads local PDF text by page and reports no layer, binary, unknown, and oversize formats truthfully', async () => {
    await writeFile(join(folder, 'paper.pdf'), fixturePdf('Heat and recovery'))
    await writeFile(join(folder, 'image.pdf'), fixturePdf(''))
    await writeFile(join(folder, 'bad.pdf'), 'not a PDF')
    await writeFile(join(folder, 'data.txt'), new Uint8Array([0xff, 0x00]))
    await writeFile(join(folder, 'code.js'), 'not executed')
    await writeFile(join(folder, 'huge.txt'), 'x')
    await truncate(join(folder, 'huge.txt'), 9 * 1024 * 1024)
    const { service } = await setup({ picker: native(folder) })
    const row = await select(service)
    const { files } = await service.preview(row, {}, signal)
    const preview = (name: string) => service.preview(row, { fileId: files!.find(f => f.name === name)!.id }, signal)
    expect((await preview('paper.pdf')).fragments[0]).toMatchObject({ page: 1, text: 'Heat and recovery' })
    expect((await preview('image.pdf')).reason).toBe('PDF_NO_TEXT')
    expect((await preview('bad.pdf')).reason).toBe('PDF_READ_FAILED')
    expect((await preview('data.txt')).reason).toBe('UNSUPPORTED_BINARY')
    expect((await preview('code.js')).reason).toBe('UNSUPPORTED_FILE')
    expect((await preview('huge.txt')).reason).toBe('SOURCE_SIZE_LIMIT')
  }, 15_000)

  it('gives every source coverage under budget, keeps same-name folders distinct, and paginates long documents', async () => {
    let selected = folder
    const { service } = await setup({ picker: { kind: 'native', pick: async () => selected } })
    await writeFile(join(folder, 'notes.md'), 'x'.repeat(80_000))
    const a = await select(service)
    selected = join(home, 'other', 'chosen')
    await mkdir(selected, { recursive: true })
    await writeFile(join(selected, 'notes.md'), 'x'.repeat(80_000))
    const b = await select(service)
    expect(a.ref.id).not.toEqual(b.ref.id)
    const first = await service.preview(a, {}, signal)
    const fileId = first.files![0]!.id
    const p1 = await service.preview(a, { fileId }, signal)
    expect(p1.next).toMatch(opaque)
    const p2 = await service.preview(a, { fileId, cursor: p1.next! }, signal)
    expect(p2.fragments[0]!.id).not.toEqual(p1.fragments[0]!.id)
    const result = await service.collect([a, b], [], signal)
    expect(result.degraded).toBe(true)
    expect(result.reason).toBe('SOURCE_TRUNCATED')
    expect(new Set(result.fragments.map(f => f.sourceId)).size).toBe(2)
    expect(new Set(result.fragments.map(f => f.id)).size).toBe(result.fragments.length)
    expect(result.fragments.map(f => f.text).join('').length).toBeLessThanOrEqual(32_000)
  })

  it('discloses uncovered source counts and resumes after already-covered fragments', async () => {
    const { service } = await setup({ picker: { kind: 'native', pick: async () => folder } })
    for (let index = 0; index < 3; index++) {
      await writeFile(join(folder, `notes-${index}.md`), Array.from({ length: 50 }, (_, line) =>
        `file ${index} line ${line} ${'x'.repeat(40)}`).join('\n'))
    }
    const record = await select(service)
    const first = await service.collect([record], [], signal)
    expect(first.reason).toBe('SOURCE_TRUNCATED')
    expect(first.coverage).toHaveLength(1)
    const coverage = first.coverage![0]!
    expect(coverage).toMatchObject({ sourceId: record.ref.id, total: 150, covered: 0, selected: 96 })
    expect(coverage.reason).toBeNull()
    expect(coverage.samples.length).toBeGreaterThan(0)
    expect(coverage.samples.every(label => typeof label === 'string' && label.length < 200)).toBe(true)
    expect(first.fragments).toHaveLength(96)
    const firstIds = [...new Set(first.fragments.map(fragment => fragment.id))]
    const second = await service.collect([record], [], signal, { covered: firstIds })
    expect(second.reason).toBeNull()
    expect(second.fragments).toHaveLength(54)
    expect(second.fragments.every(fragment => !firstIds.includes(fragment.id))).toBe(true)
    expect(second.coverage![0]).toMatchObject({ sourceId: record.ref.id, total: 150, covered: 96, selected: 54 })
  })

  it('does not guess protected directory boundaries when the host home capability is absent', async () => {
    const { service } = await setup({ noHome: true, picker: native(folder) })
    expect(service.picker()).toBeNull()
    await expect(service.pick({}, signal)).rejects.toMatchObject({ code: 'PICKER_UNAVAILABLE' })
  })

  it('sorts DSH sessions newest-first before applying the 4000-session cap', async () => {
    const controller = host()
    // Put 4005 older sessions ahead of the newest one in the host's unsorted response.
    controller.data.items = [
      ...Array.from({ length: 4005 }, (_, i) => ({
        ...summary(`old-${i}`), updatedAt: stamp - 10_000 - i, projections: { values: { title: `旧会话 ${i}` } },
      })),
      { ...summary('newest'), updatedAt: stamp + 5_000, projections: { values: { title: '今日最新 DSH 会话' } } },
    ]
    const { service, flags } = await setup({ host: controller })
    flags.consent = true
    const page = await service.search({ source: 'dsh' }, signal)
    expect(page.items[0]?.title).toBe('今日最新 DSH 会话')
    expect(page.degraded).toBe(true)
    expect(page.reason).toBe('SOURCE_TRUNCATED')
  })
})
