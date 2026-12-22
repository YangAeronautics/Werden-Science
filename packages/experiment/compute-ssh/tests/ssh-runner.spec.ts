import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { afterEach, describe, expect, it } from 'vitest'
import type { ComputeLaunchContext, ComputeTargetRecord } from '@werden-science/dsh-contracts'
import { defaultSshExec, SshComputeRunner, type SshExecFn } from '../src/ssh-runner.ts'

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'werden-ssh-runner-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length) {
    rmSync(dirs.pop()!, { recursive: true, force: true })
  }
})

const algolabTarget: ComputeTargetRecord = {
  id: 'algolab',
  label: 'ALGOLab',
  kind: 'ssh',
  hostAlias: 'ALGOLab',
  remoteBaseDir: '/wzw/hengyi_li/werden-runs',
  pythonBin: '/wzw/hengyi_li/miniconda3/bin/python',
  policy: {
    maxGpus: 1,
    allowedWorkDirs: ['/wzw/hengyi_li/werden-runs'],
    maxWalltimeMinutes: 120,
    allowedSecretEnvNames: ['DEEPSEEK_API_KEY'],
  },
  updatedAt: Date.now(),
}

describe('SshComputeRunner', () => {
  it('parses preflight, launches with structured stdin JSON & single-GPU CUDA_VISIBLE_DEVICES, caches status/logs, and fetches artifacts safely', async () => {
    const calls: { host: string; payload: Record<string, unknown> }[] = []
    const mockExec: SshExecFn = async (host, script, payloadJson) => {
      const payload = JSON.parse(payloadJson) as Record<string, unknown>
      calls.push({ host, payload })
      if (script.includes('nvidia-smi')) {
        return JSON.stringify({
          hostname: '1aliftg3632q3-0',
          pythonVersion: 'Python 3.11.9',
          tmuxAvailable: true,
          diskFreeHuman: '500T',
          writable: true,
          gpus: [{ index: 4, name: 'NVIDIA H20-3e', memoryTotalMb: 143771, memoryFreeMb: 68000, utilizationPct: 0 }],
        })
      }
      if (script.includes('REMOTE_LAUNCH') || 'supervisorSpec' in payload) {
        return JSON.stringify({
          usedTmux: true,
          tmuxSession: payload.tmuxSession,
          status: { pid: 4001, supervisorPid: 4000, state: 'running' },
        })
      }
      if ('tailLines' in payload) {
        return JSON.stringify({
          stdoutTail: 'epoch 1 loss=0.5 secret=sk-abcd1234567890efghij',
          totalLines: 1,
          metricsRaw: '{"step":1,"loss":0.5}\n',
        })
      }
      if ('relPath' in payload) {
        if (payload.relPath === '../etc/passwd') {
          return JSON.stringify({ error: 'INVALID_ARTIFACT_PATH', message: '非法路径' })
        }
        return JSON.stringify({
          bytes: 18,
          contentB64: Buffer.from('{"val_acc": 0.91}', 'utf8').toString('base64'),
        })
      }
      if (script.includes('tmux') && script.includes('kill-session')) {
        return JSON.stringify({ stopped: true, state: 'stopped' })
      }
      return JSON.stringify({
        status: { state: 'running', pid: 4001, supervisorPid: 4000, processToken: payload.processToken },
        summary: { headlineMetrics: { val_acc: 0.91 } },
        alive: true,
      })
    }

    const runner = new SshComputeRunner(mockExec)
    const pre = await runner.preflight(algolabTarget)
    expect(pre.reachable).toBe(true)
    expect(pre.gpus).toHaveLength(1)
    expect(pre.tmuxAvailable).toBe(true)

    const localRunDir = tempDir()
    const scriptFile = join(localRunDir, 'train.py')
    writeFileSync(scriptFile, 'print("hello")\n', 'utf8')
    writeFileSync(join(localRunDir, 'config.json'), JSON.stringify({ runId: 'r1' }), 'utf8')

    const handle = await runner.launch({
      runId: 'r1',
      objectId: 'exp-1',
      target: algolabTarget,
      command: { executable: 'python3', args: ['/wzw/hengyi_li/werden-runs/exp-1/r1/staged/train.py'] },
      runDir: localRunDir,
      workDir: '/wzw/hengyi_li/werden-runs/exp-1/r1',
      stagedFiles: [{ relPath: 'train.py', absPath: scriptFile }],
      gpuCount: 1,
      allocatedGpuIds: [4],
      walltimeMinutes: 30,
      processToken: 'tok-abc',
      params: { lr: 0.01 },
      env: {},
      secretEnv: { DEEPSEEK_API_KEY: 'sk-abcd1234567890efghij' },
    })
    expect(handle.tmuxSession).toBe('werden_r1')
    const launchPayload = calls[1]!.payload as { supervisorSpec: { env: Record<string, string> } }
    expect(launchPayload.supervisorSpec.env.CUDA_VISIBLE_DEVICES).toBe('4')

    const st = await runner.status(algolabTarget, handle)
    expect(st.state).toBe('running')
    expect(st.headlineMetrics).toEqual({ val_acc: 0.91 })

    const logs = await runner.logs(algolabTarget, handle, 50)
    expect(logs.stdoutTail).not.toContain('sk-abcd1234567890efghij')
    expect(logs.stdoutTail).toContain('[REDACTED')
    expect(logs.metrics).toHaveLength(1)

    const outPath = join(localRunDir, 'fetched', 'summary.json')
    const fetched = await runner.fetchArtifact(algolabTarget, handle, 'summary.json', outPath, 1024)
    expect(fetched.bytes).toBeGreaterThan(0)
    expect(readFileSync(outPath, 'utf8')).toContain('0.91')

    await expect(runner.fetchArtifact(algolabTarget, handle, '../etc/passwd', outPath, 1024))
      .rejects.toMatchObject({ code: 'INVALID_ARTIFACT_PATH' })

    const stopRes = await runner.stop(algolabTarget, handle)
    expect(stopRes.state).toBe('stopped')
  })

  it('rejects unsafe SSH hostAlias values starting with dash to prevent option injection', async () => {
    const runner = new SshComputeRunner()
    const badTarget: ComputeTargetRecord = { ...algolabTarget, hostAlias: '-oProxyCommand=calc' }
    await expect(runner.preflight(badTarget)).rejects.toMatchObject({ code: 'INVALID_SSH_HOST' })
  })

  it('propagates cancellation from preflight instead of reporting the host as unreachable', async () => {
    const cancelled = new DOMException('The operation was aborted', 'AbortError')
    const direct = new SshComputeRunner(async () => { throw cancelled })
    await expect(direct.preflight(algolabTarget)).rejects.toBe(cancelled)

    // An SSH driver that still wraps the child's abort must not turn a cancellation into "unreachable".
    const wrapped = new HarnessError('SSH 执行失败（ALGOLab）：The operation was aborted', 'SSH_EXEC_FAILED', { cause: cancelled })
    await expect(new SshComputeRunner(async () => { throw wrapped }).preflight(algolabTarget)).rejects.toBe(cancelled)

    // A genuine transport failure is still a preflight answer, not a thrown error.
    const unreachable = await new SshComputeRunner(async () => {
      throw new HarnessError('SSH 执行失败（ALGOLab）：Permission denied (publickey).', 'SSH_EXEC_FAILED')
    }).preflight(algolabTarget)
    expect(unreachable.reachable).toBe(false)
    expect(unreachable.error).toContain('Permission denied')
  })

  it('skips a half-written metrics line and passes a refused remote stop through unchanged', async () => {
    const mockExec: SshExecFn = async (_host, script, payloadJson) => {
      const payload = JSON.parse(payloadJson) as Record<string, unknown>
      if ('tailLines' in payload) {
        return JSON.stringify({
          stdoutTail: 'epoch 2 loss=0.4',
          totalLines: 1,
          metricsRaw: '{"step":1,"loss":0.5}\n{"step":2,"loss":0.4}\n{"step":3,"los',
        })
      }
      if (script.includes('tmux') && script.includes('kill-session')) {
        return JSON.stringify({ stopped: false, state: 'running', note: '远端进程未在限定时间内退出' })
      }
      return JSON.stringify({ status: { state: 'running', pid: 4001, processToken: payload.processToken }, alive: false })
    }
    const runner = new SshComputeRunner(mockExec)
    const handle = {
      runId: 'r2', targetId: 'algolab', targetKind: 'ssh' as const, runDir: tempDir(),
      remoteRunDir: '/wzw/hengyi_li/werden-runs/exp-1/r2', processToken: 'tok-abc', tmuxSession: 'werden_r2',
    }

    const logs = await runner.logs(algolabTarget, handle, 50)
    expect(logs.metrics.map(row => row.step)).toEqual([1, 2])

    const refused = await runner.stop(algolabTarget, handle)
    expect(refused).toEqual({ stopped: false, state: 'running', note: '远端进程未在限定时间内退出' })

    // A non-terminal remote status with no live supervisor or tmux session is lost, not running.
    expect((await runner.status(algolabTarget, handle)).state).toBe('lost')
  })

  it('never reaches the SSH transport for a call that was already cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    let calls = 0
    const runner = new SshComputeRunner(async () => {
      calls += 1
      throw new Error('sshExec must not run for a cancelled call')
    })
    const localRunDir = tempDir()
    writeFileSync(join(localRunDir, 'config.json'), JSON.stringify({ runId: 'r3' }), 'utf8')
    const launchCtx: ComputeLaunchContext = {
      runId: 'r3', objectId: 'exp-1', target: algolabTarget,
      command: { executable: 'python3', args: [] },
      runDir: localRunDir, workDir: '/wzw/hengyi_li/werden-runs/exp-1/r3', stagedFiles: [],
      gpuCount: 0, allocatedGpuIds: [], walltimeMinutes: 30, processToken: 'tok-abc', params: {}, env: {}, secretEnv: {},
    }
    const handle = { runId: 'r3', targetId: 'algolab', targetKind: 'ssh' as const, runDir: localRunDir, remoteRunDir: launchCtx.workDir, processToken: 'tok-abc' }
    let marked = 0

    await expect(runner.preflight(algolabTarget, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    await expect(runner.launch(launchCtx, controller.signal, () => { marked += 1 })).rejects.toMatchObject({ name: 'AbortError' })
    await expect(runner.status(algolabTarget, handle, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    await expect(runner.logs(algolabTarget, handle, 50, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    await expect(runner.stop(algolabTarget, handle, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    await expect(runner.fetchArtifact(algolabTarget, handle, 'summary.json', join(localRunDir, 'out.json'), 1024, controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toBe(0)
    // A launch that never issued its start command proves that nothing was started.
    expect(marked).toBe(0)
  })

  it('marks the start as issued before the launch call goes out and keeps a lost answer distinguishable', async () => {
    const localRunDir = tempDir()
    writeFileSync(join(localRunDir, 'config.json'), JSON.stringify({ runId: 'r4' }), 'utf8')
    const launchCtx: ComputeLaunchContext = {
      runId: 'r4', objectId: 'exp-1', target: algolabTarget,
      command: { executable: 'python3', args: [] },
      runDir: localRunDir, workDir: '/wzw/hengyi_li/werden-runs/exp-1/r4', stagedFiles: [],
      gpuCount: 0, allocatedGpuIds: [], walltimeMinutes: 30, processToken: 'tok-abc', params: {}, env: {}, secretEnv: {},
    }
    const cancelled = new DOMException('The operation was aborted', 'AbortError')
    const events: string[] = []
    const runner = new SshComputeRunner(async () => {
      events.push('sshExec')
      throw cancelled
    })

    await expect(runner.launch(launchCtx, undefined, () => { events.push('marked') })).rejects.toBe(cancelled)
    // The marker must fire first: after it, the caller has to treat the outcome as unknown and keep the reservation.
    expect(events).toEqual(['marked', 'sshExec'])
  })

  it('treats a fresh queued remote record without a live process as still starting', async () => {
    let statusCalls = 0
    const runner = new SshComputeRunner(async (_host, script, payloadJson) => {
      const payload = JSON.parse(payloadJson) as Record<string, unknown>
      if (script.includes('STARTING_WINDOW_MS') && script.includes("'starting'")) {
        statusCalls += 1
        const fresh = statusCalls === 1
        return JSON.stringify({
          status: { state: 'queued', processToken: payload.processToken, updatedAt: fresh ? Date.now() : Date.now() - 120_000 },
          alive: false,
          starting: fresh,
        })
      }
      if (script.includes('kill-session')) {
        return JSON.stringify({ stopped: false, state: 'queued', note: '远端启动结果未知（尚未记录任何进程），暂不能确认终止；请稍后刷新状态或重试停止' })
      }
      throw new Error('unexpected remote driver')
    })
    const handle = {
      runId: 'r5', targetId: 'algolab', targetKind: 'ssh' as const, runDir: tempDir(),
      remoteRunDir: '/wzw/hengyi_li/werden-runs/exp-1/r5', processToken: 'tok-abc', tmuxSession: 'werden_r5',
    }

    expect((await runner.status(algolabTarget, handle)).state).toBe('queued')
    expect((await runner.stop(algolabTarget, handle)).state).toBe('queued')
    // The same record once it is older than the launch call's own timeout proves that nothing was started.
    expect((await runner.status(algolabTarget, handle)).state).toBe('lost')
  })

  it('passes the exit facts of an already finished remote run through a stop', async () => {
    const runner = new SshComputeRunner(async () => JSON.stringify({
      stopped: true, state: 'failed', note: '远端任务已处于终态', exitCode: 3, errorTail: '脚本断言失败', finishedAt: 77,
    }))
    const handle = {
      runId: 'r6', targetId: 'algolab', targetKind: 'ssh' as const, runDir: tempDir(),
      remoteRunDir: '/wzw/hengyi_li/werden-runs/exp-1/r6', processToken: 'tok-abc',
    }
    expect(await runner.stop(algolabTarget, handle))
      .toEqual({ stopped: true, state: 'failed', note: '远端任务已处于终态', exitCode: 3, errorTail: '脚本断言失败', finishedAt: 77 })
  })

  it('never trusts a remote stop answer that claims a confirmed stop while the run is still active', async () => {
    const handle = {
      runId: 'r7', targetId: 'algolab', targetKind: 'ssh' as const, runDir: tempDir(),
      remoteRunDir: '/wzw/hengyi_li/werden-runs/exp-1/r7', processToken: 'tok-abc',
    }
    // A driver that claims a confirmed stop for an active run would release the quota of a run that executes.
    const claimsStop = new SshComputeRunner(async () => JSON.stringify({ stopped: true, state: 'running' }))
    expect(await claimsStop.stop(algolabTarget, handle)).toEqual({ stopped: false, state: 'running' })

    // An unknown state, an unknown field and text carrying a secret are all sanitised before they are stored.
    const noisy = new SshComputeRunner(async () => JSON.stringify({
      stopped: true,
      state: 'zombie',
      note: 'token=sk-abcd1234567890efghij',
      errorTail: 'password=supersecretvalue',
      exitCode: 'three',
      finishedAt: 'soon',
      unexpected: true,
    }))
    expect(await noisy.stop(algolabTarget, handle)).toEqual({
      stopped: false,
      state: 'running',
      note: 'token=[REDACTED]',
      errorTail: 'password=[REDACTED]',
    })
  })

  it('keeps a remote run active while its terminal record still has processes in the child group', async () => {
    const handle = {
      runId: 'r8', targetId: 'algolab', targetKind: 'ssh' as const, runDir: tempDir(),
      remoteRunDir: '/wzw/hengyi_li/werden-runs/exp-1/r8', processToken: 'tok-abc',
    }
    const withLeftovers = new SshComputeRunner(async (_host, script, payloadJson) => {
      const payload = JSON.parse(payloadJson) as Record<string, unknown>
      if (script.includes("'leftover'")) {
        return JSON.stringify({
          status: {
            state: 'completed', pid: 4001, supervisorPid: 4000, processToken: payload.processToken,
            exitCode: 0, finishedAt: Date.now(),
          },
          alive: false,
          starting: false,
          leftover: true,
        })
      }
      return JSON.stringify({ stopped: false, state: 'running', note: '远端状态文件已记录终态，但仍有进程在执行' })
    })
    const active = await withLeftovers.status(algolabTarget, handle)
    expect(active.state).toBe('running')
    expect(active.errorTail).toContain('completed')
    expect((await withLeftovers.stop(algolabTarget, handle)).stopped).toBe(false)

    // Once there are no live processes, report the original exit facts.
    const settled = new SshComputeRunner(async (_host, script, payloadJson) => {
      const payload = JSON.parse(payloadJson) as Record<string, unknown>
      return JSON.stringify({
        status: { state: 'completed', pid: 4001, processToken: payload.processToken, exitCode: 0 },
        alive: false,
        starting: false,
        leftover: false,
      })
    })
    expect((await settled.status(algolabTarget, handle)).state).toBe('completed')
  })

  it('reports a missing remote record as absent, so an unknown start is not mistaken for a lost run', async () => {
    const runner = new SshComputeRunner(async () => JSON.stringify({ status: null, summary: null, alive: false, starting: false }))
    const handle = {
      runId: 'r9', targetId: 'algolab', targetKind: 'ssh' as const, runDir: tempDir(),
      remoteRunDir: '/wzw/hengyi_li/werden-runs/exp-1/r9', processToken: 'tok-abc',
    }
    expect(await runner.status(algolabTarget, handle)).toMatchObject({ state: 'lost', absent: true })
    for (const status of [{ state: 'running' }, { processToken: handle.processToken, state: 'invalid' }]) {
      const invalid = new SshComputeRunner(async () => JSON.stringify({ status, alive: false }))
      await expect(invalid.status(algolabTarget, handle)).rejects.toMatchObject({ code: 'SSH_INVALID_STATUS' })
    }
    for (const answer of [{ state: 'lost', stopped: false, absent: true }, { state: 'failed', stopped: false }, { state: 'lost', stopped: true }]) {
      const result = await new SshComputeRunner(async () => JSON.stringify(answer)).stop(algolabTarget, handle)
      expect(result).toMatchObject({ state: 'running', stopped: false })
      expect(result.absent).toBe(answer.absent)
    }
  })

  it('rejects with the original AbortError when the SSH command is cancelled, without needing an ssh binary', async () => {
    const controller = new AbortController()
    controller.abort()
    let spawned = 0
    const unusedExec = (() => {
      spawned += 1
      throw new Error('execFile must not run for a cancelled call')
    }) as unknown as typeof execFile
    await expect(defaultSshExec('ALGOLab', 'print(1)', '{}', 5000, controller.signal, unusedExec))
      .rejects.toBe(controller.signal.reason)
    expect(spawned).toBe(0)

    // An illegal alias is refused before anything is spawned, cancelled or not.
    await expect(defaultSshExec('-oProxyCommand=calc', 'print(1)', '{}', 5000, undefined, unusedExec))
      .rejects.toMatchObject({ code: 'INVALID_SSH_HOST' })
    expect(spawned).toBe(0)

    /** A child process stand-in that answers through the callback exactly like `execFile` does. */
    const fakeExec = (answer: (cb: (error: Error | null, stdout: string, stderr: string) => void) => void) => ((
      _file: string,
      _args: readonly string[],
      _options: unknown,
      callback: (error: Error | null, stdout: string, stderr: string) => void,
    ) => {
      answer(callback)
      return { stdin: { end() {} } }
    }) as unknown as typeof execFile

    const aborted = new DOMException('The operation was aborted', 'AbortError')
    await expect(defaultSshExec('ALGOLab', 'print(1)', '{}', 5000, undefined, fakeExec(cb => cb(aborted, '', ''))))
      .rejects.toBe(aborted)

    const failed = Object.assign(new Error('Command failed'), { code: 255 })
    const wrapped = defaultSshExec('ALGOLab', 'print(1)', '{}', 5000, undefined, fakeExec(cb => cb(failed, '', 'Permission denied (publickey).')))
    await expect(wrapped).rejects.toMatchObject({ code: 'SSH_EXEC_FAILED', cause: failed })
    await expect(wrapped).rejects.toThrow(/Permission denied/)

    await expect(defaultSshExec('ALGOLab', 'print(1)', '{}', 5000, undefined, fakeExec(cb => cb(null, '{"ok":true}', ''))))
      .resolves.toBe('{"ok":true}')
  })
})
