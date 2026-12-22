import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { createWorkerPool } from '../src/worker-pool.ts'

const caller = () => new AbortController().signal
const request = (id:number) => JSON.stringify({id,op:'text',inputs:['a']})+'\n'
function fixture(options: {idleMs?:number; requestMs?:number} = {}) {
  const log: string[] = []
  let respond = true
  const exited = Promise.withResolvers<boolean>()
  const response = Promise.withResolvers<void>()
  function spawn(spec:{argv:string[]}) {
    const textOnly = spec.argv.includes('--text-only')
    log.push(`spawn:${textOnly}`)
    const stdout = new PassThrough(), stdin = new PassThrough()
    const done = Promise.withResolvers<{exitCode:number}>()
    const info = {model:'m',revision:'1234567',dtype:'q8',runtime:'llama',dim:768,text_only:textOnly}
    stdout.write(JSON.stringify({ready:true,info})+'\n')
    let graceful = false
    stdin.on('data',(chunk:Buffer) => {
      const {op,id} = JSON.parse(chunk.toString())
      log.push(`${op}:${id}`)
      if (op === 'quit') {
        graceful = true
        stdout.end(JSON.stringify({id,ok:true})+'\n')
        done.resolve({exitCode:0})
      } else {
        response.resolve()
        if (respond) stdout.write(JSON.stringify({id,ok:true})+'\n')
      }
    })
    return {stdin,stdout,done:done.promise,terminate() {log.push('terminate');stdout.end();done.resolve({exitCode:1})},
      async waitForExit() {log.push('wait');return graceful || await exited.promise} }
  }
  const fallback = vi.fn(async () => {log.push('fallback');return 'fallback'})
  const pool = createWorkerPool(() => ({spawn,resolveExecutable:async () => 'digup'}),'digup',() => '.',fallback,
    {idleMs:5000,requestMs:2000,quitMs:1000,...options})
  return {pool,log,exited,response,stall() {respond=false},fallback}
}

describe('DigUp worker pool', () => {
  it('uses one handshake for a probe and concurrent requests without crossing replies',async () => {
    const f=fixture()
    const output=await Promise.all(['',request(1),request(2)].map(input => f.pool.run(['worker'],input,caller())))
    expect(output.map(s => s.split('\n').length)).toEqual([1,2,2])
    expect(output.slice(1).map(s=>JSON.parse(s.split('\n')[1]!).id)).toEqual([1,2])
    expect(f.log).toEqual(['spawn:false','text:1','text:2'])
    f.exited.resolve(true)
    await f.pool.dispose()
    expect(f.log.slice(-2)).toEqual(['terminate','wait'])
  })
  it('confirms quit before changing mode, and evicts the idle worker',async () => {
    const f=fixture({idleMs:20})
    await f.pool.run(['worker'],'',caller())
    await f.pool.run(['worker','--text-only'],'',caller())
    expect(f.log).toEqual(['spawn:false','quit:0','wait','spawn:true'])
    await vi.waitFor(()=>expect(f.log.slice(-2)).toEqual(['quit:0','wait']))
    await f.pool.dispose()
  })
  it('releases the resident model before delegating a speed measurement',async () => {
    const f=fixture()
    await f.pool.run(['worker'],'',caller())
    await expect(f.pool.run(['speed','--model'],undefined,caller())).resolves.toBe('fallback')
    expect(f.log).toEqual(['spawn:false','quit:0','wait','fallback'])
    await expect(f.pool.run(['download-model'],undefined,caller())).resolves.toBe('fallback')
    await f.pool.dispose()
  })
  it.each(['caller','timeout','dispose'] as const)('waits for confirmed exit on %s',async mode => {
    const f=fixture({requestMs:mode==='timeout'?100:3000}); f.stall()
    const controller=new AbortController()
    const pending=f.pool.run(['worker'],request(1),controller.signal)
    let settled=false
    const rejection=expect(pending).rejects.toMatchObject({name:mode==='timeout'?'TimeoutError':'AbortError'}).then(()=>{settled=true})
    await f.response.promise
    if (mode==='caller') controller.abort()
    const shutdown=mode==='dispose' ? f.pool.dispose() : undefined
    await vi.waitFor(()=>expect(f.log).toContain('wait'))
    expect(settled).toBe(false)
    expect(f.log.slice(-2)).toEqual(['terminate','wait'])
    f.exited.resolve(true)
    await rejection
    await (shutdown ?? f.pool.dispose())
  })
  it('cancels a queued request without interrupting the active request',async () => {
    const f=fixture(); f.stall()
    const activeController=new AbortController(), queuedController=new AbortController()
    const active=f.pool.run(['worker'],request(1),activeController.signal)
    await f.response.promise
    const queued=f.pool.run(['worker'],request(2),queuedController.signal)
    queuedController.abort()
    await expect(queued).rejects.toBe(queuedController.signal.reason)
    expect(f.log).toEqual(['spawn:false','text:1'])
    f.exited.resolve(true)
    activeController.abort()
    await expect(active).rejects.toBe(activeController.signal.reason)
    await f.pool.dispose()
  })
})
