import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { buildObjectSegments, buildSegments } from '../src/segments.ts'

const roots: string[] = []
function temporary() {
  const dir = mkdtempSync(join(tmpdir(), 'digup-segments-'))
  roots.push(dir)
  return dir
}
afterEach(() => { for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true }) })

function upload(bytes: Buffer, image = false) {
  const dataRoot = temporary()
  const folder = join(dataRoot, 'uploads', 'src')
  mkdirSync(folder, { recursive: true })
  const fileExt = image ? '.png' : '.md'
  const path = join(folder, 'source' + fileExt)
  writeFileSync(path, bytes)
  const blobSha256 = createHash('sha256').update(bytes).digest('hex')
  const source = { sourceKind: image ? 'image' as const : 'document' as const, fileExt, sourceId: 'src', title: '素材', blobSha256, activeParseId: blobSha256, byteSize: bytes.length, updatedAt: 1, createdAt: 1 }
  const row = { id: 'segment', anchorId: 'anchor', sourceId: 'src', sourceSha256: blobSha256, modality: image ? 'image' : 'text', text: bytes.toString(), start: 0, end: bytes.length }
  const ws = { dataRoot, pathFor: () => join(dataRoot, 'uploads'), materialIngest: { uploadSegments: () => [row] } } as unknown as WerdenWorkspaceService
  return { ws, source, row, path }
}

describe('anchored DigUp segments', () => {
  it('retains exact UTF-8 Markdown byte ranges with the stored material and anchor IDs', () => {
    const { ws, source, row } = upload(Buffer.from('# 标题\r\n🪨证据'))
    row.start = Buffer.byteLength('# 标题\r\n')
    row.text = '🪨证据'
    expect(buildSegments(ws, source, 'R1')).toEqual([{ materialId: 'segment', anchorId: 'anchor', modality: 'text', input: row.text }])
    row.text = 'other'
    expect(() => buildSegments(ws, source, 'R1')).toThrow(/原文/)
  })
  it('indexes upload images only in R2, checks magic and binds the canonical file to its digest', () => {
    const { ws, source, path } = upload(Buffer.from('89504e470d0a1a0a', 'hex'), true)
    expect(buildSegments(ws, source, 'R1')).toEqual([])
    expect(buildSegments(ws, source, 'R2')).toEqual([{ materialId: 'segment', anchorId: 'anchor', modality: 'image', input: realpathSync.native(path) }])
    writeFileSync(path, Buffer.alloc(8))
    expect(() => buildSegments(ws, source, 'R2')).toThrow(/摘要/)
    const wrong = upload(Buffer.from('not a PNG'), true)
    expect(() => buildSegments(wrong.ws, wrong.source, 'R2')).toThrow(/标头/)
  })
  it('rejects stale segment hashes, wrong modality, traversal, and redirected source directories', () => {
    const { ws, source, row, path } = upload(Buffer.from('hi'))
    row.sourceSha256 = 'old'
    expect(() => buildSegments(ws, source, 'R1')).toThrow(/来源/)
    row.sourceSha256 = source.blobSha256
    row.modality = 'image'
    expect(() => buildSegments(ws, source, 'R1')).toThrow(/来源/)
    expect(() => buildSegments(ws, { ...source, sourceId: '../other' }, 'R1')).toThrow(/标识/)
    const external = temporary()
    writeFileSync(join(external, 'source.md'), 'hi')
    symlinkSync(external, join(path, '..', '..', 'redirect'), 'junction')
    expect(() => buildSegments(ws, { ...source, sourceId: 'redirect' }, 'R1')).toThrow(/规范/)
  })
  it('links live conclusions to active-parse sentences and their evidence anchors', () => {
    const { source } = upload(Buffer.from('x'))
    const entry = { entryId: 'entry', sentenceId: 'sentence', parseId: 'parse', conclusionZh: '结论', provenanceStatus: 'live' }
    const ws = {
      evidence: { materialsForParse: () => [{ materialId: 'block-material', anchorId: 'anchor', blockId: 'block', text: 'evidence' }] },
      materialGallery: { get: () => ({ caption: 'figure', parseId: 'parse', qaInsights: [{questionSummary: 'question', distilledZh: 'answer'}] }) },
      textLibrary: {
        listSentencesForPaper: () => [{ sentenceId: 'sentence', blockId: 'block', parseId: 'parse', originalText: 'original' }],
        listForRetrieval: () => [{ ...entry, entryId:'curated', originalText:'original', zhTranslation:'译文' }, { ...entry, entryId:'wrong-parse', parseId:'old' }],
      },
      experimentLibrary: { listForRetrieval: () => [entry, { ...entry, provenanceStatus: 'stale' }, { ...entry, parseId: 'old' }, { ...entry, sentenceId: 'unresolved' }] },
    } as unknown as WerdenWorkspaceService
    expect(buildSegments(ws, { ...source, sourceKind: 'paper', activeParseId: 'parse' }, 'R1')).toEqual([
      { materialId: 'block-material', anchorId: 'anchor', modality: 'text', input: 'figure\nquestion\nanswer\nevidence' },
      { materialId: 'sentence', anchorId: 'anchor', modality: 'text', input: 'original' },
      { materialId: 'curated', anchorId: 'anchor', modality: 'text', input: 'original\n译文' },
      { materialId: 'entry', anchorId: 'anchor', modality: 'text', input: '结论' },
    ])
  })
  it('builds dual-domain text and R2 image segments for frozen figure Objects and skips unfrozen drafts', async () => {
    const dataRoot = temporary()
    const objId = '99820000-0000-4000-8000-000000000077'
    const assetsDir = join(dataRoot, 'objects', objId, 'assets')
    mkdirSync(assetsDir, { recursive: true })
    const pngPath = join(assetsDir, 'fig1.png')
    writeFileSync(pngPath, Buffer.from('89504e470d0a1a0a', 'hex'))

    let currentVersion = 0
    const mockObjects = {
      inspect: async () => ({
        id: objId,
        kind: 'figure' as const,
        status: 'active' as const,
        currentVersion,
        draftRevision: 2,
        assets: ['fig1.png'],
      }),
      readDeliverable: async () => ({
        kind: 'figure' as const,
        version: currentVersion,
        files: [{ name: 'plot.py', text: '# hypersonic shock heat flux', version: currentVersion }],
      }),
    }
    const ws = {
      dataRoot,
      pathFor: (key: string) => (key === 'objectsRoot' ? join(dataRoot, 'objects') : dataRoot),
      topicObjectSnapshot: () => ({
        objects: [{ objectId: objId, kind: 'figure', state: 'active', title: 'Shock Heat Flux Figure' }],
      }),
      objects: mockObjects,
    } as unknown as WerdenWorkspaceService

    expect(await buildObjectSegments(ws, objId, 'R2')).toEqual([])
    currentVersion = 1
    expect(await buildObjectSegments(ws, objId, 'R1')).toEqual([
      {
        materialId: `object:${objId}`,
        anchorId: `werden:figure/${objId}@v1`,
        modality: 'text',
        input: 'Shock Heat Flux Figure\n# hypersonic shock heat flux',
      },
    ])
    expect(await buildObjectSegments(ws, objId, 'R2')).toEqual([
      {
        materialId: `object:${objId}`,
        anchorId: `werden:figure/${objId}@v1`,
        modality: 'text',
        input: 'Shock Heat Flux Figure\n# hypersonic shock heat flux',
      },
      {
        materialId: `object:${objId}`,
        anchorId: `werden:figure/${objId}@v1`,
        modality: 'image',
        input: realpathSync.native(pngPath),
      },
    ])
  })
})
