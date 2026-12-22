import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as workspace from '@werden-science/dsh-workspace'
import { expect, it } from 'vitest'
import { hash, paperDirectory, readFigureImage } from '../src/fulltext.ts'
import { scanInbox } from '../src/ingest-inbox.ts'

it('deduplicates inbox bytes across names and restarts, keeps local papers globally searchable, and isolates bad files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'werden-inbox-')), ctx = new Context(), next = new Context()
  const signal = new AbortController().signal
  try {
    await ctx.plugin(workspace, {dataRoot: root}).await()
    const ws = ctx.werdenWorkspace, inbox = ws.pathFor('libraryInbox')
    expect(await scanInbox(ws, signal)).toEqual({imported: 0, skipped: 0, errors: []})
    const pdf = Buffer.from('%PDF-1.4\ntest'), png = Buffer.from('PNG test image'), note = Buffer.from('Short note')
    for (const [name, bytes] of [['paper.pdf', pdf], ['copy.PDF', pdf], ['a.png', png], ['b.md', note], ['bad.pdf', note], ['ignored.exe', pdf]] as const) {
      await writeFile(join(inbox, name), bytes)
    }
    expect(await scanInbox(ws, signal)).toMatchObject({imported: 3, skipped: 2, errors: [{filename: 'bad.pdf', code: 'INVALID_PDF'}]})
    const [paper] = ws.paperCatalog.list()
    expect(paper).toMatchObject({source: 'inbox', sourceId: hash(pdf), topicIds: []})
    expect(ws.paperCatalog.search(paper!.title, null)).toHaveLength(1)
    expect(ws.materialIngest.list()).toHaveLength(3)
    for (const job of ws.materialIngest.list()) {
      const source = ws.materialIngest.getSource(job.sourceId)!
      expect(job.stage).toBe('queued')
      const dir = join(ws.pathFor(source.sourceKind === 'paper' ? 'librarySourcePapers' : 'libraryUploads'), source.sourceId)
      expect((await stat(join(dir, `source${source.fileExt}`), {bigint:true})).ino).toBe((await stat(join(ws.pathFor('libraryBlobs'), source.blobSha256), {bigint:true})).ino)
      if (source.sourceKind === 'paper') expect(JSON.parse(await readFile(join(dir,'meta.json'),'utf8')).paperId).toBe(paper!.paperId)
    }
    expect(await readdir(inbox)).toHaveLength(6)
    expect(await scanInbox(ws, signal)).toMatchObject({imported: 0, skipped: 5})
    await writeFile(join(inbox, 'b.md'), 'Edited short note')
    expect(await scanInbox(ws, signal)).toMatchObject({imported: 1, skipped: 4})
    expect(ws.materialIngest.list()).toHaveLength(4)
    await ctx.fiber.dispose()
    await next.plugin(workspace, {dataRoot:root}).await()
    expect(await scanInbox(next.werdenWorkspace, signal)).toMatchObject({imported:0, skipped:5})
    await expect(scanInbox(next.werdenWorkspace, AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'})
  } finally { await ctx.fiber.dispose(); await next.fiber.dispose(); await rm(root, {recursive:true, force:true}) }
})

it('reads a legacy PDF and figure even with new metadata present, preferring new bytes when present', async () => {
  const root = await mkdtemp(join(tmpdir(), 'werden-layout-')), ctx = new Context(), signal = new AbortController().signal
  try {
    await ctx.plugin(workspace, {dataRoot:root}).await()
    const ws = ctx.werdenWorkspace, old = join(ws.pathFor('libraryPapers'), 'sample'), current = join(ws.pathFor('librarySourcePapers'), 'sample')
    const oldFigure = join(old, 'parse', 'p', 'images'), newFigure = join(ws.pathFor('libraryDerived'), 'sample', 'parse', 'p', 'figures')
    await mkdir(oldFigure, {recursive:true}); await mkdir(current, {recursive:true}); await mkdir(newFigure, {recursive:true})
    await writeFile(join(old, 'source.pdf'), '%PDF-old'); await writeFile(join(oldFigure, 'f.png'), 'old')
    expect(await paperDirectory(ws, 'sample')).toBe(old)
    expect(String(await readFigureImage(ws, 'sample','p','f.png',signal))).toBe('old')
    await writeFile(join(current, 'source.pdf'), '%PDF-new'); await writeFile(join(newFigure, 'f.png'), 'new')
    expect(await paperDirectory(ws, 'sample')).toBe(current)
    expect(String(await readFigureImage(ws, 'sample','p','f.png',signal))).toBe('new')
    await expect(readFigureImage(ws,'sample','../escape','f.png',signal)).rejects.toMatchObject({code:'INVALID_PATH'})
  } finally { await ctx.fiber.dispose(); await rm(root, {recursive:true,force:true}) }
})
