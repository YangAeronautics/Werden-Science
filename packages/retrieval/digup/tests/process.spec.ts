import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { managedRunner } from '../src/process.ts'

function fixture() {
  const stdout = new PassThrough()
  const started = Promise.withResolvers<void>()
  const done = Promise.withResolvers<{exitCode:number}>()
  const quiescent = Promise.withResolvers<boolean>()
  const child = { stdout, done:done.promise, collected:{stdout:{readFrom:() => ({text:'one\ntwo',lossy:false})}},
    terminate:vi.fn(), waitForExit:vi.fn(() => quiescent.promise) }
  const spawn = vi.fn((_spec: {stdio:{stdout:unknown}}) => { started.resolve(); return child })
  const runner = managedRunner(() => ({resolveExecutable:async () => 'digup', spawn}), 'digup', () => '.')
  return { runner, started:started.promise, done, quiescent, stdout, child, spawn }
}

describe('managed DigUp subprocess', () => {
  it('delivers split UTF-8 before exit, strips CRLF, and returns the final undelimited line', async () => {
    const f = fixture()
    const first = Promise.withResolvers<void>()
    const lines: string[] = []
    const work = f.runner.run(['download-model'], undefined, new AbortController().signal, undefined, line => {
      lines.push(line)
      first.resolve()
    })
    await f.started
    expect(f.spawn.mock.calls[0]?.[0].stdio.stdout).toBe('pipe')
    const bytes = Buffer.from('文\r\n')
    f.stdout.write(bytes.subarray(0,1))
    f.stdout.write(bytes.subarray(1))
    await first.promise
    expect(lines).toEqual(['文'])
    f.done.resolve({exitCode:0})
    f.stdout.end('file\ndone')
    await expect(work).resolves.toBe('done')
    expect(lines).toEqual(['文','file','done'])
    await f.runner.dispose()
    expect(f.child.terminate).not.toHaveBeenCalled()
  })

  it.each(['caller','dispose'] as const)('aborts via %s and waits for managed process quiescence', async mode => {
    const f = fixture()
    const controller = new AbortController()
    const work = f.runner.run(['download-model'], undefined, controller.signal, undefined, vi.fn())
    const rejected = expect(work).rejects.toMatchObject({name:'AbortError'})
    await f.started
    if (mode === 'caller') controller.abort()
    let disposed = false
    const shutdown = f.runner.dispose().then(() => { disposed = true })
    await vi.waitFor(() => expect(f.child.waitForExit).toHaveBeenCalledOnce())
    expect(disposed).toBe(false)
    expect(f.child.terminate).toHaveBeenCalledOnce()
    f.done.resolve({exitCode:1})
    f.quiescent.resolve(true)
    await Promise.all([rejected,shutdown])
    await expect(f.runner.run([],undefined,new AbortController().signal)).rejects.toMatchObject({name:'AbortError'})
    expect(f.spawn).toHaveBeenCalledOnce()
  })

  it.each(['overflow','observer'] as const)('terminates and waits on %s failure', async mode => {
    const f = fixture()
    const error = new Error('observer')
    const work = f.runner.run(['download-model'],undefined,new AbortController().signal,undefined,() => {throw error})
    const rejected = mode === 'observer' ? expect(work).rejects.toBe(error) : expect(work).rejects.toMatchObject({code:'DIGUP_OUTPUT_INCOMPLETE'})
    await f.started
    f.quiescent.resolve(true)
    f.stdout.write(mode === 'overflow' ? Buffer.alloc(65_537) : 'event\n')
    await rejected
    expect(f.child.waitForExit).toHaveBeenCalledOnce()
    expect(f.child.terminate).toHaveBeenCalledOnce()
    f.done.resolve({exitCode:1})
    await f.runner.dispose()
  })

  it('keeps full collected stdout when there is no line observer', async () => {
    const f = fixture()
    const work = f.runner.run(['worker'], '', new AbortController().signal)
    await f.started
    expect(f.spawn.mock.calls[0]?.[0].stdio.stdout).toEqual({maxBytes:4*1024*1024})
    f.done.resolve({exitCode:0})
    await expect(work).resolves.toBe('one\ntwo')
    await f.runner.dispose()
  })
})
