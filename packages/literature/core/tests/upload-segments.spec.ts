import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { IngestJob, MaterialSourceInput } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { hash } from '../src/fulltext.ts'
import { parseUpload } from '../src/upload-segments.ts'

it('publishes UTF-8 byte ranges and an original-image segment only after verifying the source', async () => {
  const root = await mkdtemp(join(tmpdir(),'upload-segments-'))
  try {
    const dir = join(root,'item'); await mkdir(dir)
    const save = vi.fn(), signal = new AbortController().signal
    const parse = async (bytes:Buffer, sourceKind: 'document' | 'image', fileExt:string, digest=hash(bytes), abort=signal) => {
      const source:MaterialSourceInput = {sourceId:'item', sourceKind, fileExt, blobSha256:digest, byteSize:bytes.length,title:'截图'}
      const ws = {pathFor:()=>root, materialIngest:{getSource:()=>source, saveUploadSegments:save}} as unknown as WerdenWorkspaceService
      await writeFile(join(dir,`source${fileExt}`),bytes)
      return parseUpload(ws, {sourceId:'item',sourceKind,sourceSha256:digest} as IngestJob, abort)
    }
    const md = Buffer.from('\uFEFF' + '中'.repeat(2046) + '😀\r\n' + 'é'.repeat(3000))
    expect(await parse(md,'document','.md')).toEqual({parseId:hash(md), extractor:'markdown-utf8'})
    const segments = save.mock.calls[0]![2] as {start:number;end:number;text:string;modality:string}[]
    let start = 0
    for (const segment of segments) {
      expect(segment.start).toBe(start)
      expect(segment.modality).toBe('text')
      expect(md.subarray(start,segment.end)).toEqual(Buffer.from(segment.text))
      expect(segment.text.length).toBeLessThanOrEqual(2048)
      start = segment.end
    }
    expect(start).toBe(md.length)
    const png = Buffer.from('89504e470d0a1a0a01','hex')
    expect(await parse(png,'image','.png')).toEqual({parseId:hash(png),extractor:'original-image'})
    expect(save).toHaveBeenLastCalledWith('item',hash(png),[{start:0,end:png.length,text:'截图',modality:'image'}])
    await expect(parse(png,'image','.jpeg')).rejects.toMatchObject({code:'UPLOAD_INVALID_TYPE'})
    await expect(parse(Buffer.from([255]),'document','.md')).rejects.toMatchObject({code:'UPLOAD_INVALID_UTF8'})
    await expect(parse(md,'document','.md',hash(png))).rejects.toMatchObject({code:'UPLOAD_SOURCE_CHANGED'})
    await expect(parse(md,'document','.md',hash(md),AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'})
    expect(save).toHaveBeenCalledTimes(2)
  } finally { await rm(root, {recursive:true,force:true}) }
})
