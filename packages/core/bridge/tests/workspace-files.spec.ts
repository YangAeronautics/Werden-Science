import { listenFetchSafeServer } from '../../../../scripts/test-support/fetch-safe-ports.ts'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { link, mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as bridge from '../src/index.ts'
import { serveWorkspaceFiles } from '../src/workspace-files.ts'

describe('owner workspace file routes', () => {
  const ctx = new Context()
  let handler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | undefined
  const server = createServer((req, res) => handler ? void handler(req, res) : res.writeHead(404).end())
  let base: string, root: string, dispose: () => Promise<void>
  const textPath = 'topics/topic/研究 note.md'
  const get = (route: string, query: Record<string, string> = {}, owner = true) =>
    fetch(`${base}${route}?${new URLSearchParams(query)}`, { headers: owner ? { cookie: 'owner' } : {} })

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'werden-readonly-'))
    await ctx.plugin(workspace, { dataRoot: root }).await()
    ctx.provide('webServer' as never, { register: (r: { handler: typeof handler }) => {
      handler = r.handler
      return () => { handler = undefined }
    } } as never)
    ctx.provide('connection' as never, {
      fetch: { register: () => async () => {} },
      admit: (req: IncomingMessage) => ({ peer: { principal: { kind: req.headers.cookie === 'owner' ? 'owner' : 'guest' }, signal: new AbortController().signal } }),
    } as never)
    ctx.provide('werdenAgents' as never, {} as never)
    ctx.provide('sessionController' as never, {} as never)
    const fiber = ctx.plugin(bridge)
    await fiber.await()
    dispose = async () => { await fiber.dispose() }
    await listenFetchSafeServer(server)
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/werden/api/workspace/`
    for (const dir of ['topics/topic', 'library/papers', 'schedules', 'objects/one']) await mkdir(join(root, dir), { recursive: true })
    await writeFile(join(root, textPath), '第一行\r\n第二行\r\n第三行')
    await writeFile(join(root, 'library/papers/small.pdf'), Buffer.from([37, 80, 68, 70, 0, 255]))
    await writeFile(join(root, 'objects/one/chart.svg'), '<svg/>')
    await writeFile(join(root, 'schedules/empty.txt'), '')
    await writeFile(join(root, '.werden/hidden.txt'), 'hidden')
    await symlink(join(root, '.werden'), join(root, 'topics/topic/redirect'), 'junction')
    await link(join(root, '.werden/hidden.txt'), join(root, 'topics/topic/alias.txt'))
  })
  afterAll(async () => {
    try {
      if (dispose) await dispose()
      expect(handler).toBeUndefined()
      if (base) expect((await get('entries')).status).toBe(404)
    } finally {
      server.closeAllConnections()
      if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()))
      await ctx.fiber.dispose()
      if (root) await rm(root, { recursive: true, force: true })
    }
  })

  it('requires an owner on all three routes before inspecting the path', async () => {
    for (const route of ['entries', 'file', 'bytes']) {
      const denied = await get(route, { path: textPath }, false)
      expect(denied.status).toBe(403)
      expect(await denied.json()).toMatchObject({ code: 'FORBIDDEN' })
    }
  })

  it('lists public roots, real metadata and an explicit truncation marker', async () => {
    const tree = await (await get('entries')).json() as { entries: { path: string }[]; truncated: boolean }
    expect(tree.truncated).toBe(false)
    expect(tree.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: textPath, name: '研究 note.md', kind: 'file', size: Buffer.byteLength('第一行\r\n第二行\r\n第三行'), mtimeMs: expect.any(Number) }),
      ...['topics', 'library', 'objects', 'schedules'].map(path => expect.objectContaining({ path, kind: 'folder' })),
    ]))
    expect(tree.entries.some(e => /redirect|alias|hidden|\.werden/.test(e.path))).toBe(false)
    expect(await (await get('entries', { limit: '1' })).json()).toMatchObject({ entries: [expect.any(Object)], truncated: true })
    expect(await (await get('entries', { path: 'objects', stat: '1' })).json()).toMatchObject({ kind: 'directory' })
  })

  it('reads one-based UTF-8 line pages and streams bounded bytes with a version', async () => {
    const stat = await (await get('entries', { path: textPath, stat: '1' })).json() as { version: string }
    const page = await get('file', { path: textPath, offset: '2', limit: '1' })
    expect(page.headers.get('cache-control')).toBe('no-store, no-transform')
    expect((await page.clone().arrayBuffer()).byteLength).toBe(Number(page.headers.get('content-length')))
    expect(await page.json()).toEqual({ offset: 2, text: '第二行', eof: false, version: stat.version })
    expect(await (await get('file', { path: textPath, offset: '3' })).json()).toMatchObject({ text: '第三行', eof: true })
    expect(await (await get('file', { path: textPath, offset: '999' })).json()).toMatchObject({ text: '', eof: true })
    const pdf = await get('bytes', { path: 'library/papers/small.pdf' })
    expect(pdf.headers.get('x-workspace-version')).toBeTruthy()
    expect(pdf.headers.get('cache-control')).toBe('no-store, no-transform')
    expect(pdf.headers.get('content-disposition')).toBe('attachment')
    expect([...new Uint8Array(await pdf.arrayBuffer())]).toEqual([37, 80, 68, 70, 0, 255])
    expect((await (await get('bytes', { path: 'schedules/empty.txt' })).arrayBuffer()).byteLength).toBe(0)
  })

  it('denies private paths and links across all path-consuming operations', async () => {
    for (const path of ['objects/one/draft/report-layout.json', 'objects/one/versions/1/REPORT-LAYOUT.JSON',
      'objects/one/object.json', 'objects/one/OBJECT.JSON', 'objects/one/.report-sources/key', 'objects/one/.manuscript-next-key/main.md', '.werden/hidden.txt', '/topics/test', 'C:\\data\\test', 'topics/../objects/one/chart.svg', 'topics/topic/redirect/hidden.txt', 'topics/topic/alias.txt', 'topics/.WeRdEn/a', 'skills/local', 'objects/CON.txt']) {
      for (const route of ['entries', 'file', 'bytes']) {
        const denied = await get(route, { path })
        expect(denied.status).toBe(403)
        expect(await denied.json()).toMatchObject({ code: 'FORBIDDEN_PATH' })
      }
    }
  })

  it('reports missing files, invalid paging, unsupported text and oversize files', async () => {
    expect((await get('file', { path: 'schedules/no-file.txt' })).status).toBe(404)
    expect((await get('file', { path: textPath, offset: '0' })).status).toBe(400)
    expect((await get('file', { path: textPath, limit: '501' })).status).toBe(400)
    expect((await get('file', { path: 'library/papers/small.pdf' })).status).toBe(415)
    const path = 'schedules/large.bin'
    await writeFile(join(root, path), '')
    await truncate(join(root, path), 32 * 1024 * 1024 + 1)
    for (const route of ['file', 'bytes']) expect((await get(route, { path })).status).toBe(413)
  })

  it('preserves cancellation and leaves unrelated routes untouched', async () => {
    const signal = AbortSignal.abort()
    const res = {} as ServerResponse
    expect(await serveWorkspaceFiles(ctx.werdenWorkspace, 'snapshot', new URLSearchParams(), res, signal)).toBe(false)
    await expect(serveWorkspaceFiles(ctx.werdenWorkspace, 'workspace/entries', new URLSearchParams(), res, signal)).rejects.toBe(signal.reason)
  })
})
