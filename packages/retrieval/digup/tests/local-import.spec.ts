import { createHash } from 'node:crypto'
import { link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createModelDownloads, modelManifest } from '../src/download.ts'

vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return {...fs,rename:vi.fn(fs.rename)}
})
const renameMock = vi.mocked(rename)
const payloads = ['local text model fixture','local media model fixture']
const manifest = modelManifest.map((file,i) => ({...file,bytes:Buffer.byteLength(payloads[i]!),sha256:createHash('sha256').update(payloads[i]!).digest('hex')}))
const [text,media] = manifest as [typeof manifest[number],typeof manifest[number]]
const failure = (reason:string) => ({degraded:true,reason,verified:false})
let scratch:string, source:string, target:string
let request:ReturnType<typeof vi.fn<typeof fetch>>, manager:ReturnType<typeof createModelDownloads>

beforeEach(async () => {
  scratch = await mkdtemp(join(await realpath(tmpdir()),'digup-local-'))
  source = join(scratch,'source')
  target = join(scratch,'models')
  await mkdir(source)
  await Promise.all(manifest.map((file,i) => writeFile(join(source,file.name),payloads[i]!)))
  request = vi.fn<typeof fetch>()
  manager = createModelDownloads(target,{manifest,fetch:request})
})
afterEach(async () => {
  await manager.dispose()
  await rm(scratch,{recursive:true,force:true})
  renameMock.mockClear()
})

async function contents(dir:string) {
  return Promise.all(manifest.map(file => readFile(join(dir,file.name),'utf8')))
}

// Windows queries documented DriveInfo/attribute APIs via a short PowerShell check.
describe('offline DigUp model import', {timeout:30000}, () => {
  it('verifies both pinned names and stages fresh copies without using network or touching download partials', async () => {
    await mkdir(target)
    await writeFile(join(target,text.name+'.partial'),'download bytes')
    await writeFile(join(target,text.name),'old text')
    await writeFile(join(source,'not-a-model.gguf'),'unrelated')
    const packs = manifest.map(file => ({id:file.id,name:file.name,total:file.bytes,bytes:file.bytes,state:'ready',reason:null}))
    expect(await manager.importLocalModels(source)).toEqual({degraded:false,reason:null,verified:true,packages:packs})
    expect(await manager.verify()).toEqual(packs)
    expect(await contents(target)).toEqual(payloads)
    expect(await contents(source)).toEqual(payloads)
    expect(await readdir(target)).toEqual([text.name,text.name+'.partial',media.name].sort())
    expect(await readFile(join(target,text.name+'.partial'),'utf8')).toBe('download bytes')
    expect(request).not.toHaveBeenCalled()
  })

  it.each(['relative', 'sub/../models', '\\\\example.invalid\\share', '//example.invalid/share', '\\\\?\\C:\\models', '\\\\.\\PhysicalDrive0', 'file:///C:/models', '/../../elsewhere', 'C:\\nul.txt', 'C:\\models:stream', '\x00'])('rejects nonlocal/ambiguous input %j', async directory => {
    expect(await manager.importLocalModels(directory)).toEqual(failure('DIGUP_LOCAL_INVALID'))
    expect(request).not.toHaveBeenCalled()
  })

  it('rejects a missing source directory or manifest member, without creating a model directory', async () => {
    expect(await manager.importLocalModels(join(scratch,'absent'))).toEqual(failure('DIGUP_LOCAL_MISSING'))
    await rm(join(source,media.name))
    expect(await manager.importLocalModels(source)).toEqual(failure('DIGUP_LOCAL_MISSING'))
    await expect(readdir(target)).rejects.toMatchObject({code:'ENOENT'})
  })

  it('rejects a wrong length or same-length wrong SHA-256 and retains both prior installations', async () => {
    await mkdir(target)
    const originals = ['installed text','installed media']
    await Promise.all(manifest.map((file,i) => writeFile(join(target,file.name),originals[i]!)))
    await writeFile(join(source,media.name),'short')
    expect(await manager.importLocalModels(source)).toEqual(failure('DIGUP_LOCAL_INTEGRITY'))
    await writeFile(join(source,media.name),'x'.repeat(media.bytes))
    expect(await manager.importLocalModels(source)).toEqual(failure('DIGUP_LOCAL_INTEGRITY'))
    expect(await contents(target)).toEqual(originals)
    expect(await readdir(target)).toEqual(manifest.map(file => file.name).sort())
    expect(await readFile(join(source,media.name),'utf8')).toBe('x'.repeat(media.bytes))
  })

  it('rejects a linked path component and a hard-linked weight, even when the bytes match', async () => {
    const junction = join(scratch,'linked-directory')
    await symlink(scratch,junction,process.platform === 'win32' ? 'junction' : 'dir')
    expect(await manager.importLocalModels(join(junction,'source'))).toEqual(failure('DIGUP_LOCAL_INVALID'))
    const outside = join(scratch,'outside-weight')
    await writeFile(outside,payloads[1]!)
    await rm(join(source,media.name))
    await link(outside,join(source,media.name))
    expect(await manager.importLocalModels(source)).toEqual(failure('DIGUP_LOCAL_INVALID'))
    await expect(readdir(target)).rejects.toMatchObject({code:'ENOENT'})
    await rm(junction) // Test teardown never recurses through a self-referential directory link.
  })

  it('rejects source/target overlap without touching either', async () => {
    const overlapping = createModelDownloads(join(source,'models'),{manifest,fetch:request})
    expect(await overlapping.importLocalModels(source)).toEqual(failure('DIGUP_LOCAL_INVALID'))
    expect(await contents(source)).toEqual(payloads)
    await expect(readdir(join(source,'models'))).rejects.toMatchObject({code:'ENOENT'})
  })

  it('restores both files after an I/O error midway through publication', async () => {
    await mkdir(target)
    const originals = ['untouched text','untouched media']
    await Promise.all(manifest.map((file,i) => writeFile(join(target,file.name),originals[i]!)))
    const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    renameMock.mockImplementationOnce(fs.rename).mockImplementationOnce(fs.rename).mockImplementationOnce(fs.rename)
      .mockRejectedValueOnce(Object.assign(new Error('Cannot rename fixture'),{code:'EIO'}))
    expect(await manager.importLocalModels(source)).toEqual(failure('DIGUP_LOCAL_FAILED'))
    expect(await contents(target)).toEqual(originals)
    expect(await readdir(target)).toEqual(manifest.map(file => file.name).sort())
  })

  it('mutually excludes active imports and downloads, without pausing either operation', async () => {
    const other = createModelDownloads(target,{manifest,fetch:request})
    const stop = new AbortController()
    const work = manager.importLocalModels(source,stop.signal)
    const rejected = expect(work).rejects.toBeInstanceOf(DOMException)
    expect(await other.importLocalModels(source)).toEqual(failure('DIGUP_LOCAL_BUSY'))
    expect((await other.download({source:'official'})).degraded).toBe(true)
    expect((await manager.pause()).degraded).toBe(true)
    expect(request).not.toHaveBeenCalled()
    stop.abort()
    await rejected
    request.mockResolvedValue(new Response(payloads[0]!))
    const download = other.download({source:'official',package:'text'})
    expect(await manager.importLocalModels(source)).toEqual(failure('DIGUP_LOCAL_BUSY'))
    expect(await download).toEqual({degraded:false,reason:null})
    expect(await readFile(join(target,text.name),'utf8')).toBe(payloads[0])
    await other.dispose()
  })

  it.each(['caller','dispose'])('rolls back a %s cancellation and drains temp files', async initiator => {
    await mkdir(target)
    await writeFile(join(target,text.name),'original')
    const abort = new AbortController()
    const abortReason = new DOMException('fixture interruption','AbortError')
    let cleanup:Promise<void>|undefined
    const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    renameMock.mockImplementationOnce(async (from,to) => {
      await fs.rename(from,to)
      if (initiator === 'caller') abort.abort(abortReason)
      else cleanup = manager.dispose()
    })
    const work = manager.importLocalModels(source,abort.signal)
    if (initiator === 'caller') await expect(work).rejects.toBe(abortReason)
    else await expect(work).rejects.toMatchObject({name:'AbortError'})
    await cleanup
    expect(await readdir(target)).toEqual([text.name])
    expect(await readFile(join(target,text.name),'utf8')).toBe('original')
  })
})
