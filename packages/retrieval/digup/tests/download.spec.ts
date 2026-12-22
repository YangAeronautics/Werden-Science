import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createModelDownloads, modelManifest, type PackageStatus } from '../src/download.ts'

// Only fixture sizes/digests are replaced. Tests exercise the production addressing and filesystem paths.
const payload = ['sample text', 'sample media']
const manifest = modelManifest.map((file,i) => ({...file, bytes:Buffer.byteLength(payload[i]!), sha256:createHash('sha256').update(payload[i]!).digest('hex')}))
const text = manifest[0]!
let folder:string
beforeEach(async () => { folder=await mkdtemp(join(tmpdir(),'digup-download-')) })
afterEach(async () => { await rm(folder,{recursive:true,force:true}) })

describe('verified DigUp model installation', () => {
  it.each(['official','hf-mirror','mirror'] as const)('downloads both pinned files from %s and reports real disk bytes', async source => {
    const request=vi.fn<typeof fetch>(async url => new Response(payload[manifest.findIndex(file=>String(url).endsWith('/'+file.name))]!))
    const events:PackageStatus[]=[]
    const manager=createModelDownloads(folder,{manifest,fetch:request,onProgress:state=>events.push(state)})
    expect((await manager.status()).map(s=>s.state)).toEqual(['missing','missing'])
    expect(await manager.download({source})).toEqual({degraded:false,reason:null})
    const host = source==='official'?'huggingface.co':'hf-mirror.com'
    expect(request.mock.calls.map(([url])=>url)).toEqual(manifest.map(f=>`https://${host}/ggml-org/embeddinggemma-2-GGUF/resolve/bfcd298762cc34d0357ece5ebdd31791a3a374d8/${f.name}`))
    expect((await manager.verify()).map(s=>[s.state,s.bytes])).toEqual(manifest.map(f=>['ready',f.bytes]))
    expect(events.filter(e=>e.state==='verifying')).toHaveLength(2)
    await manager.download({source,package:'text'})
    expect(request).toHaveBeenCalledTimes(2)
    await writeFile(join(folder,text.name),'x'.repeat(text.bytes))
    // Same-length rewrites can keep dev/ino/mtime on coarse filesystems; status still has to recheck bytes.
    expect((await manager.status())[0]).toMatchObject({state:'failed',reason:expect.stringContaining('SHA-256')})
  })

  it('reuses a verified HF snapshot and falls back to HTTP for a corrupt cache file', async () => {
    const cacheFolder=join(folder,'cache','snapshots','rev')
    await mkdir(cacheFolder,{recursive:true})
    await writeFile(join(cacheFolder,text.name),payload[0]!)
    await writeFile(join(cacheFolder,manifest[1]!.name),'x'.repeat(manifest[1]!.bytes))
    const request=vi.fn<typeof fetch>(async()=>new Response(payload[1]))
    const manager=createModelDownloads(folder,{manifest,cacheFolder,fetch:request})
    expect((await manager.download({source:'mirror'})).degraded).toBe(false)
    expect(request).toHaveBeenCalledTimes(1)
    expect((await manager.verify()).map(s=>s.state)).toEqual(['ready','ready'])
  })

  it('checks each redirect and preserves Range on a trusted CDN', async () => {
    await writeFile(join(folder,text.name+'.partial'),'sam')
    const request=vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null,{status:302,headers:{location:'/cdn-redirect'}}))
      .mockResolvedValueOnce(new Response(null,{status:307,headers:{location:'https://cas-bridge.xethub.hf.co/blob'}}))
      .mockResolvedValueOnce(new Response(payload[0]!.slice(3),{status:206,headers:{'content-range':`bytes 3-${text.bytes-1}/${text.bytes}`}}))
    const manager=createModelDownloads(folder,{manifest,fetch:request})
    expect((await manager.download({source:'official',package:'text'})).degraded).toBe(false)
    expect(request.mock.calls.slice(1).map(([url])=>url)).toEqual(['https://huggingface.co/cdn-redirect','https://cas-bridge.xethub.hf.co/blob'])
    for (const [,init] of request.mock.calls) {
      expect(init).toMatchObject({redirect:'manual',credentials:'omit'})
      expect(new Headers(init?.headers).get('range')).toBe('bytes=3-')
    }
  })

  it.each(['https://other.example/model','https://huggingface.co.other.example/model','http://huggingface.co/model','https://user@huggingface.co/model','https://huggingface.co:8443/model'])('blocks redirect to %s before contacting it', async location => {
    const request=vi.fn<typeof fetch>(async()=>new Response(null,{status:302,headers:{location}}))
    const manager=createModelDownloads(folder,{manifest,fetch:request})
    expect(await manager.download({source:'mirror',package:'text'})).toMatchObject({degraded:true,reason:expect.stringContaining('白名单')})
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('bounds relative redirect loops', async () => {
    const request=vi.fn<typeof fetch>(async()=>new Response(null,{status:308,headers:{location:'/loop'}}))
    const manager=createModelDownloads(folder,{manifest,fetch:request})
    expect(await manager.download({source:'mirror',package:'text'})).toMatchObject({degraded:true,reason:expect.stringContaining('次数超限')})
    expect(request).toHaveBeenCalledTimes(6)
  })

  it.each([200,206])('resumes safely when server answers %i', async status => {
    await writeFile(join(folder,text.name+'.partial'),'sam')
    const request=vi.fn<typeof fetch>(async (_url,init) => {
      expect(new Headers(init?.headers).get('range')).toBe('bytes=3-')
      return status===200 ? new Response(payload[0]) : new Response(payload[0]!.slice(3),{status,headers:{'Content-Range':`bytes 3-${text.bytes-1}/${text.bytes}`}})
    })
    const manager=createModelDownloads(folder,{manifest,fetch:request})
    expect((await manager.status())[0]).toMatchObject({state:'partial',bytes:3})
    expect((await manager.download({source:'mirror',package:'text'})).degraded).toBe(false)
    expect(await readFile(join(folder,text.name),'utf8')).toBe(payload[0])
    expect((await manager.status())[1]?.state).toBe('missing')
  })

  it('starts over once when a resumed transfer has a corrupt prefix', async () => {
    await writeFile(join(folder,text.name+'.partial'),'bad')
    const ranges: Array<string | null> = []
    const manager = createModelDownloads(folder,{manifest,fetch:async (_url,init) => {
      const range = new Headers(init?.headers).get('range')
      ranges.push(range)
      return range ? new Response(payload[0]!.slice(3),{status:206,headers:{'Content-Range':`bytes 3-${text.bytes-1}/${text.bytes}`}}) : new Response(payload[0])
    }})
    expect(await manager.download({source:'official',package:'text'})).toMatchObject({degraded:false})
    expect(ranges).toEqual(['bytes=3-',null])
    expect(await readFile(join(folder,text.name),'utf8')).toBe(payload[0])
  })

  it('rejects the wrong range and keeps the previous partial untouched', async () => {
    const path=join(folder,text.name+'.partial')
    await writeFile(path,'sam')
    const manager=createModelDownloads(folder,{manifest,fetch:async()=>new Response('bad',{status:206,headers:{'Content-Range':'bytes 0-2/11'}})})
    expect(await manager.download({source:'official',package:'text'})).toMatchObject({degraded:true,reason:expect.stringContaining('Content-Range')})
    expect(await readFile(path,'utf8')).toBe('sam')
    await expect(readFile(join(folder,text.name))).rejects.toMatchObject({code:'ENOENT'})
  })

  it('rejects corrupt same-length files before publishing and permits a clean retry', async () => {
    const request=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('x'.repeat(text.bytes))).mockResolvedValueOnce(new Response(payload[0]))
    const manager=createModelDownloads(folder,{manifest,fetch:request})
    expect(await manager.download({source:'official',package:'text'})).toMatchObject({degraded:true,reason:expect.stringContaining('SHA-256')})
    await expect(readFile(join(folder,text.name))).rejects.toMatchObject({code:'ENOENT'})
    expect((await manager.status())[0]).toMatchObject({state:'failed',bytes:0})
    expect((await manager.download({source:'official',package:'text'})).degraded).toBe(false)
  })

  it('keeps truncated transfers, publishes a complete partial without network, rejects unknown sources', async () => {
    const request=vi.fn<typeof fetch>(async()=>new Response('sam'))
    const manager=createModelDownloads(folder,{manifest,fetch:request})
    expect((await manager.download({source:'unknown' as 'mirror'})).degraded).toBe(true)
    expect(request).not.toHaveBeenCalled()
    expect((await manager.download({source:'mirror',package:'text'})).degraded).toBe(true)
    expect((await manager.status())[0]).toMatchObject({state:'failed',bytes:3})
    await writeFile(join(folder,text.name+'.partial'),payload[0]!)
    expect((await manager.download({source:'mirror',package:'text'})).degraded).toBe(false)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('pauses and drains the active writer, preserves partial bytes, and locks concurrent managers', async () => {
    const request=vi.fn<typeof fetch>(async (_url,init) => new Response(new ReadableStream({start(stream){
      stream.enqueue(Buffer.from('sam'))
      init!.signal!.addEventListener('abort',()=>stream.error(init!.signal!.reason),{once:true})
    }})))
    const manager=createModelDownloads(folder,{manifest,fetch:request})
    const work=manager.download({source:'mirror'})
    await vi.waitFor(async()=>expect((await manager.status())[0]).toMatchObject({state:'downloading',bytes:3}))
    const other=createModelDownloads(folder,{manifest,fetch:async()=>new Response(payload[0])})
    expect((await other.download({source:'official'})).degraded).toBe(true)
    expect((await manager.pause()).degraded).toBe(false)
    expect(await work).toMatchObject({degraded:true,reason:'下载已暂停'})
    expect((await manager.status())[0]).toMatchObject({bytes:3,state:'partial'})
    expect((await other.download({source:'official',package:'text'})).degraded).toBe(false)
  })

  it.each(['external','dispose'])('drains on %s abort and propagates AbortError', async cause => {
    let started!:()=>void
    const fetching=new Promise<void>(resolve=>{started=resolve})
    const request:typeof fetch=async (_url,init) => new Promise((_resolve,reject)=>{
      init!.signal!.addEventListener('abort',()=>reject(init!.signal!.reason),{once:true})
      started()
    })
    const manager=createModelDownloads(folder,{manifest,fetch:request})
    const controller=new AbortController()
    const rejected=expect(manager.download({source:'mirror'},controller.signal)).rejects.toMatchObject({name:'AbortError'})
    await fetching
    if (cause==='external') controller.abort(); else await manager.dispose()
    await rejected
    if (cause==='external') expect((await manager.status())[0]?.state).toBe('missing')
    else await expect(manager.status()).rejects.toMatchObject({name:'AbortError'})
  })
})
