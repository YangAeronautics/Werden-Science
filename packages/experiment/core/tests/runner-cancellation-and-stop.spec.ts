import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  ComputeLaunchContext,
  ComputeRunner,
  ComputeStopResult,
  ComputeTargetRecord,
  ComputeTargetUpsertInput,
} from '@werden-science/dsh-contracts'
import * as workspace from '@werden-science/dsh-workspace'
import { ManagedRunService } from '../src/index.ts'
import {
  isPidAlive,
  isProcessGroupAlive,
  isTerminalRunState,
  LOCAL_SUPERVISOR_SOURCE,
  LocalComputeRunner,
  rethrowIfCancelled,
  resolveStopOutcome,
  resolveVanishedRun,
  terminateWindowsPid,
  type DiskStatusFile,
} from '../src/local-runner.ts'

const nodeRequire = createRequire(import.meta.url)

const dirs: string[] = []
function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'werden-exp-cancel-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  while (dirs.length) {
    const dir = dirs.pop()!
    // On Windows a killed supervisor/child can keep a directory handle briefly after exit.
    for (let attempt = 0; ; attempt += 1) {
      try {
        rmSync(dir, { recursive: true, force: true })
        break
      } catch (error) {
        if (attempt >= 20) throw error
        await new Promise(resolve => setTimeout(resolve, 250))
      }
    }
  }
})

const abortError = (): Error => new DOMException('The operation was aborted', 'AbortError')
const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

/** Run a function and return exactly what it threw, so error identity can be asserted. */
function captureThrown(run: () => void): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  return undefined
}

function localTarget(runDir: string): ComputeTargetRecord {
  return {
    id: 'local',
    label: 'Local',
    kind: 'local',
    policy: { maxGpus: 1, allowedWorkDirs: [runDir], maxWalltimeMinutes: 120 },
    updatedAt: Date.now(),
  }
}

function localLaunchContext(runDir: string, executable: string, args: readonly string[] = []): ComputeLaunchContext {
  return {
    runId: 'local-run',
    objectId: 'o1',
    target: localTarget(runDir),
    command: { executable, args },
    runDir,
    workDir: runDir,
    stagedFiles: [],
    gpuCount: 0,
    allocatedGpuIds: [],
    walltimeMinutes: 5,
    processToken: 'tok-local',
    params: {},
    env: {},
    secretEnv: {},
  }
}

function localHandle(runDir: string, processToken = 'tok-local') {
  return { runId: 'local-run', targetId: 'local', targetKind: 'local' as const, runDir, processToken }
}

/**
 * A PID that certainly no longer exists: one real child exits and is reaped at module load.
 * Acquiring it synchronously once keeps process startup out of the 10s beforeAll hook and the
 * per-case 5s timer under full-suite load; cases may reuse the same verified-dead PID.
 */
function acquireDeadPid(): number {
  const child = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore', windowsHide: true })
  if (child.status !== 0 || !child.pid) {
    throw new Error(`failed to acquire an exited child PID (status=${String(child.status)}, error=${String(child.error)})`)
  }
  return child.pid
}
const DEAD_PID = acquireDeadPid()

const algolabPolicy: ComputeTargetRecord['policy'] = {
  maxGpus: 1,
  allowedWorkDirs: ['/wzw/hengyi_li/werden-runs'],
  maxWalltimeMinutes: 120,
  allowedSecretEnvNames: ['WERDEN_PROBE_PRESENT', 'WERDEN_PROBE_ABSENT'],
}

function sshTarget(ws: workspace.WerdenWorkspaceService, policy: ComputeTargetRecord['policy'] = algolabPolicy): ComputeTargetRecord {
  const input: ComputeTargetUpsertInput = {
    id: 'algolab',
    label: 'ALGOLab',
    kind: 'ssh',
    hostAlias: 'ALGOLab',
    remoteBaseDir: '/wzw/hengyi_li/werden-runs',
    pythonBin: 'python3',
    policy,
  }
  return ws.computeTargets.upsert(input)
}

async function setupWorkspace() {
  const root = tempRoot()
  const ctx = new Context()
  await ctx.plugin(workspace, { dataRoot: root }).await()
  const ws = ctx.werdenWorkspace
  ws.upsertTopic({ id: 't1', slug: 'video-exp', title: '视频实验', phase: 'experimenting', updatedAt: Date.now() })
  const exp = await ws.createObject('experiment', 't1', { title: '取消与停止语义' })
  const service = new ManagedRunService(ctx, ws)
  return { ctx, ws, exp, service }
}

function fakeSshRunner(overrides: Partial<ComputeRunner> = {}): ComputeRunner {
  return {
    kind: 'ssh',
    async preflight(t) {
      return {
        targetId: t.id, kind: 'ssh', reachable: true, hostname: 'algolab-0',
        gpus: [
          { index: 4, name: 'NVIDIA H20-3e', memoryTotalMb: 143771, memoryFreeMb: 68000, utilizationPct: 0 },
          { index: 7, name: 'NVIDIA H20-3e', memoryTotalMb: 143771, memoryFreeMb: 69000, utilizationPct: 0 },
        ],
        policy: t.policy, activeReservedGpus: 0, availableQuotaGpus: 1,
      }
    },
    async launch(c) {
      return { runId: c.runId, targetId: c.target.id, targetKind: 'ssh', runDir: c.runDir, remoteRunDir: c.workDir, processToken: c.processToken }
    },
    async status() { return { state: 'running', pid: 1234 } },
    async logs(_t, h) { return { runId: h.runId, stdoutTail: '', totalLines: 0, metrics: [] } },
    async stop() { return { stopped: true, state: 'stopped' } },
    async fetchArtifact() { return { bytes: 0 } },
    ...overrides,
  }
}

describe('cancellation helpers', () => {
  it('classifies terminal states and rethrows only cancellations', () => {
    expect(['completed', 'failed', 'stopped', 'lost'].every(isTerminalRunState)).toBe(true)
    expect(isTerminalRunState('queued')).toBe(false)
    expect(isTerminalRunState('running')).toBe(false)

    const cancelled = abortError()
    expect(captureThrown(() => rethrowIfCancelled(cancelled))).toBe(cancelled)
    expect(captureThrown(() => rethrowIfCancelled(new Error('spawn ENOENT')))).toBeUndefined()

    const controller = new AbortController()
    controller.abort()
    // A spawn failure that never observed the abort must still surface the caller's cancellation.
    expect(captureThrown(() => rethrowIfCancelled(new Error('spawn ENOENT'), controller.signal))).toBe(controller.signal.reason)
    expect(captureThrown(() => rethrowIfCancelled(new Error('spawn ENOENT'), new AbortController().signal))).toBeUndefined()
  })

  it('treats a PID this process may not signal as alive and never probes groups on Windows', () => {
    expect(isPidAlive(process.pid)).toBe(true)
    expect(isPidAlive(undefined)).toBe(false)
    expect(isPidAlive(0)).toBe(false)
    expect(isPidAlive(1.5)).toBe(false)
    expect(isProcessGroupAlive(undefined)).toBe(false)
    // Negative PIDs address process groups on POSIX only, so Windows must not probe them.
    if (process.platform === 'win32') expect(isProcessGroupAlive(process.pid)).toBe(false)
  })

  it('terminates a real local child process on Windows via taskkill with a native fallback', async () => {
    if (process.platform !== 'win32') return
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true })
    try {
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', () => resolve())
        child.once('error', reject)
      })
      expect(isPidAlive(child.pid)).toBe(true)
      const errors: string[] = []
      await terminateWindowsPid(child.pid!, errors)
      for (let i = 0; i < 50 && isPidAlive(child.pid); i += 1) await sleep(50)
      expect(isPidAlive(child.pid)).toBe(false)
    } finally {
      if (child.pid && isPidAlive(child.pid)) {
        try {
          process.kill(child.pid, 'SIGKILL')
        } catch (error) {
          void error
        }
      }
    }
  })

  it('makes every local runner operation observe a cancelled call before touching the run', async () => {
    const runner = new LocalComputeRunner()
    const cancelled = new AbortController()
    cancelled.abort()
    const runDir = tempRoot()
    const target = localTarget(runDir)
    const handle = localHandle(runDir)
    for (const call of [
      () => runner.preflight(target, cancelled.signal),
      () => runner.launch(localLaunchContext(runDir, process.execPath), cancelled.signal),
      () => runner.status(target, handle, cancelled.signal),
      () => runner.logs(target, handle, 10, cancelled.signal),
      () => runner.stop(target, handle, cancelled.signal),
      () => runner.fetchArtifact(target, handle, 'summary.json', join(runDir, 'out.json'), 1024, cancelled.signal),
    ]) {
      await expect(call()).rejects.toMatchObject({ name: 'AbortError' })
    }
    // A cancelled launch starts nothing at all.
    expect(existsSync(join(runDir, 'status.json'))).toBe(false)
  })

  it('returns the handle of a local run whose launch was cancelled after its supervisor exists', async () => {
    const runner = new LocalComputeRunner()
    const runDir = tempRoot()
    const handle = await runner.launch(localLaunchContext(runDir, process.execPath, ['-e', 'setInterval(() => {}, 1000)']), AbortSignal.timeout(50))
    // The caller cancelled while the supervisor was already starting, so the run exists and must not be lost.
    expect(handle.supervisorPid).toEqual(expect.any(Number))
    expect(handle.runDir).toBe(runDir)

    await runner.stop(localTarget(runDir), handle)
    for (let i = 0; i < 50 && isPidAlive(handle.supervisorPid); i += 1) await sleep(100)
    expect(isPidAlive(handle.supervisorPid)).toBe(false)
  }, 15_000)
})

describe('resolveStopOutcome', () => {
  it('reports stopped only when every tracked process is confirmed gone', () => {
    expect(resolveStopOutcome({ diskState: 'running', stillAlive: [], signalErrors: [] }))
      .toEqual({ stopped: true, state: 'stopped' })
  })

  it('keeps the run active and names the survivors when a process outlives the signals', () => {
    const outcome = resolveStopOutcome({
      diskState: 'running',
      stillAlive: [4321],
      signalErrors: ['SIGTERM → PID 4321: kill EPERM'],
    })
    expect(outcome.stopped).toBe(false)
    expect(outcome.state).toBe('running')
    expect(outcome.note).toContain('PID 4321 仍存活')
    expect(outcome.note).toContain('EPERM')
  })

  it('preserves a terminal state the supervisor wrote itself', () => {
    expect(resolveStopOutcome({ diskState: 'running', stillAlive: [], signalErrors: [], terminalStateAfterWait: 'failed' }))
      .toEqual({ stopped: true, state: 'failed' })
  })

  it('keeps the run active when a process group outlives the signals, even if a terminal state was written', () => {
    const outcome = resolveStopOutcome({
      diskState: 'running',
      stillAlive: [],
      survivingGroups: [4321],
      signalErrors: [],
      terminalStateAfterWait: 'stopped',
    })
    expect(outcome.stopped).toBe(false)
    expect(outcome.state).toBe('running')
    expect(outcome.note).toContain('进程组 4321 仍存活')
  })

  it('reports a terminal record with survivors as active, never as a terminal state', () => {
    // A run whose record already says `completed` must not be reported terminal while its processes execute.
    const outcome = resolveStopOutcome({
      diskState: 'completed',
      stillAlive: [4321],
      signalErrors: [],
      terminalStateAfterWait: 'completed',
    })
    expect(outcome.stopped).toBe(false)
    expect(outcome.state).toBe('running')
    expect(outcome.note).toContain('PID 4321 仍存活')
  })
})

describe('resolveVanishedRun', () => {
  const running: DiskStatusFile = { state: 'running', pid: 4321, supervisorPid: 4322, processToken: 'tok' }

  it('keeps a terminal state the supervisor wrote between the two reads', () => {
    const finished: DiskStatusFile = { ...running, state: 'completed', exitCode: 0, finishedAt: 99 }
    const result = resolveVanishedRun(running, finished, 'tok', 500)
    expect(result.outcome).toEqual({ stopped: true, state: 'completed', exitCode: 0, finishedAt: 99 })
    expect(result.lostRecord).toBeUndefined()
  })

  it('marks a run lost only when the latest record is still active', () => {
    const result = resolveVanishedRun(running, { ...running, updatedAt: 10 }, 'tok', 500)
    expect(result.outcome).toEqual({ stopped: false, state: 'lost', note: '目标进程已退出，标记为 lost' })
    expect(result.lostRecord).toMatchObject({ state: 'lost', updatedAt: 500, finishedAt: 500, errorTail: '停止时进程已不存在' })
    expect(resolveVanishedRun(running, undefined, 'tok', 500).lostRecord).toMatchObject({ state: 'lost', pid: 4321 })
  })

  it('never writes over a record that now belongs to another run', () => {
    const result = resolveVanishedRun(running, { ...running, processToken: 'other' }, 'tok', 500)
    expect(result.lostRecord).toBeUndefined()
    expect(result.outcome).toMatchObject({ stopped: false, state: 'lost' })
    expect(result.outcome.note).toContain('processToken')
  })
})

describe('LocalComputeRunner stop against a status file', () => {
  it('reports the run\'s own exit facts when it already finished', async () => {
    const runDir = tempRoot()
    writeFileSync(join(runDir, 'status.json'), JSON.stringify({
      state: 'failed', pid: DEAD_PID, supervisorPid: DEAD_PID, processToken: 'tok', exitCode: 3, errorTail: '脚本断言失败', finishedAt: 77,
    }), 'utf8')
    const outcome = await new LocalComputeRunner().stop(localTarget(runDir), localHandle(runDir, 'tok'))
    expect(outcome).toEqual({ stopped: true, state: 'failed', exitCode: 3, errorTail: '脚本断言失败', finishedAt: 77 })
  })

  it('never signals the PIDs of a terminal record, and keeps a fresh one active while they live', async () => {
    const runDir = tempRoot()
    const statusPath = join(runDir, 'status.json')
    const runner = new LocalComputeRunner()
    const target = localTarget(runDir)
    const handle = localHandle(runDir, 'tok')
    // This process is certainly alive, and it is certainly not a leftover of the recorded run.
    const foreign = process.pid
    const record = (finishedAt: number): string => JSON.stringify({
      state: 'completed', pid: foreign, supervisorPid: foreign, processToken: 'tok', exitCode: 0, finishedAt,
    })

    // A fresh terminal record naming live processes may still have leftovers of its own: nothing is signalled,
    // nothing is written, and the run keeps its quota.
    const freshRecord = record(Date.now())
    writeFileSync(statusPath, freshRecord, 'utf8')
    const fresh = await runner.stop(target, handle)
    expect(fresh).toMatchObject({ stopped: false, state: 'running' })
    expect(fresh.note).toContain(`PID ${foreign} 仍存活`)
    expect(readFileSync(statusPath, 'utf8')).toBe(freshRecord)
    expect((await runner.status(target, handle)).state).toBe('running')

    // Age alone proves neither ownership nor exit: no signals, no quota release, no change to exit facts.
    const old = record(Date.now() - 600_000)
    writeFileSync(statusPath, old, 'utf8')
    expect(await runner.stop(target, handle)).toMatchObject({ stopped: false, state: 'running' })
    expect((await runner.status(target, handle)).state).toBe('running')
    expect(readFileSync(statusPath, 'utf8')).toBe(old)
    expect(isPidAlive(foreign)).toBe(true)
  })

  it('marks a run whose processes are gone lost', async () => {
    const runDir = tempRoot()
    const statusPath = join(runDir, 'status.json')
    const runner = new LocalComputeRunner()
    const target = localTarget(runDir)
    const handle = localHandle(runDir, 'tok')

    writeFileSync(statusPath, JSON.stringify({ state: 'running', pid: DEAD_PID, supervisorPid: DEAD_PID, processToken: 'tok' }), 'utf8')
    const lost = await runner.stop(target, handle)
    expect(lost).toMatchObject({ stopped: false, state: 'lost' })
    expect(JSON.parse(readFileSync(statusPath, 'utf8'))).toMatchObject({ state: 'lost', pid: DEAD_PID, supervisorPid: DEAD_PID })
  })

  it('leaves another run\'s record untouched', async () => {
    const runDir = tempRoot()
    const statusPath = join(runDir, 'status.json')
    const runner = new LocalComputeRunner()
    const target = localTarget(runDir)
    const handle = localHandle(runDir, 'tok')

    const foreign = { state: 'running', pid: DEAD_PID, processToken: 'other' }
    writeFileSync(statusPath, JSON.stringify(foreign), 'utf8')
    const refused = await runner.stop(target, handle)
    expect(refused).toMatchObject({ stopped: false, state: 'lost' })
    expect(JSON.parse(readFileSync(statusPath, 'utf8'))).toEqual(foreign)
  })
})

describe.runIf(process.platform !== 'win32')('POSIX process groups', () => {
  /**
   * Kill whatever still belongs to a group created by this test, so a failing expectation never leaves a stray
   * process behind. Only a group this test created is ever signalled: `Number('')` is 0, and `kill(-0)` would
   * hit the whole process group of the test runner itself.
   */
  function killOwnGroup(pgid: number | undefined, created: ReadonlySet<number>): void {
    if (!safePid(pgid) || !created.has(pgid)) return
    try { process.kill(-pgid, 'SIGKILL') } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
    }
  }

  /** A PID that is safe to signal: a real, positive, integral process id (never `Number('') === 0`). */
  function safePid(pid: number | undefined): pid is number {
    return pid !== undefined && Number.isSafeInteger(pid) && pid > 1
  }

  /**
   * Start a detached group leader and hand back its PID (= PGID), recorded as owned by this test. A `detached`
   * spawn makes the child a group leader on POSIX, so its PID is the group id and nobody else can share it.
   */
  async function startGroupLeader(script: string, created: Set<number>): Promise<number> {
    const leader = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'], detached: true })
    const pgid = leader.pid
    if (!safePid(pgid)) {
      throw new Error(`detached leader did not report a usable pid: ${String(pgid)}`)
    }
    created.add(pgid)
    let stdout = ''
    leader.stdout?.setEncoding('utf8')
    leader.stdout?.on('data', chunk => { stdout += String(chunk) })
    await new Promise<void>((resolve, reject) => {
      leader.once('error', reject)
      leader.once('close', () => resolve())
    })
    leader.unref()
    const reported = Number(stdout.trim())
    // The leader writes its own PID, which must be the very group this test just created.
    if (reported !== pgid) throw new Error(`leader reported ${String(stdout.trim())}, expected ${pgid}`)
    return pgid
  }

  const createdGroups = new Set<number>()

  it('sees a process group whose leader already exited', async () => {
    const script = [
      "const { spawn } = require('node:child_process');",
      // The member inherits the group of this process, which is its own group leader and exits right away.
      "const member = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], { stdio: 'ignore' });",
      'member.unref();',
      'process.stdout.write(String(process.pid));',
    ].join('\n')
    const pgid = await startGroupLeader(script, createdGroups)
    try {
      expect(isPidAlive(pgid)).toBe(false)
      expect(isProcessGroupAlive(pgid)).toBe(true)

      process.kill(-pgid, 'SIGKILL')
      for (let i = 0; i < 50 && isProcessGroupAlive(pgid); i += 1) await sleep(100)
      expect(isProcessGroupAlive(pgid)).toBe(false)
    } finally {
      killOwnGroup(pgid, createdGroups)
    }
  }, 15_000)

  it('kills a grandchild that outlives the child leader and ignores SIGTERM', async () => {
    const runDir = tempRoot()
    const script = [
      "const fs = require('node:fs');",
      "const { spawn } = require('node:child_process');",
      "const grandchild = spawn(process.execPath, ['-e', 'process.on(\"SIGTERM\", () => {}); setInterval(() => {}, 1000);'], { stdio: 'ignore' });",
      "fs.writeFileSync(process.env.WERDEN_RUN_DIR + '/grandchild.pid', String(grandchild.pid));",
      'setInterval(() => {}, 1000);',
    ].join('\n')
    const scriptPath = join(runDir, 'orphan.cjs')
    writeFileSync(scriptPath, script, 'utf8')

    const runner = new LocalComputeRunner()
    const handle = await runner.launch(localLaunchContext(runDir, process.execPath, [scriptPath]))
    let childPid: number | undefined
    try {
      const grandchildPath = join(runDir, 'grandchild.pid')
      for (let i = 0; i < 100 && !existsSync(grandchildPath); i += 1) await sleep(100)
      expect(existsSync(grandchildPath)).toBe(true)
      const grandchildPid = Number(readFileSync(grandchildPath, 'utf8'))
      childPid = (JSON.parse(readFileSync(join(runDir, 'status.json'), 'utf8')) as DiskStatusFile).pid
      expect(childPid).toEqual(expect.any(Number))
      // From here on only a group this run actually created may be signalled.
      if (safePid(childPid)) createdGroups.add(childPid)
      expect(isPidAlive(childPid)).toBe(true)
      expect(isPidAlive(grandchildPid)).toBe(true)
      expect(isProcessGroupAlive(childPid)).toBe(true)

      // The supervisor exits as soon as its direct child closes, leaving the SIGTERM-ignoring grandchild behind.
      const outcome = await runner.stop(localTarget(runDir), handle)
      expect(outcome).toMatchObject({ stopped: true, state: 'stopped' })
      expect(isPidAlive(grandchildPid)).toBe(false)
      expect(isProcessGroupAlive(childPid)).toBe(false)
      expect((JSON.parse(readFileSync(join(runDir, 'status.json'), 'utf8')) as DiskStatusFile).state).toBe('stopped')
    } finally {
      killOwnGroup(childPid, createdGroups)
      const supervisorPid = handle.supervisorPid
      if (safePid(supervisorPid)) {
        try { process.kill(supervisorPid, 'SIGKILL') } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
        }
      }
    }
  }, 30_000)
})

describe('ManagedRunService cancellation, stop confirmation and launch guards', () => {
  it('propagates cancellation from preflight and launch instead of reporting a missing interpreter or absent credential', async () => {
    const { ctx, ws, service } = await setupWorkspace()
    try {
      const cancelled = new AbortController()
      cancelled.abort()
      await expect(service.preflightTarget('local', cancelled.signal)).rejects.toMatchObject({ name: 'AbortError' })
      await expect(new LocalComputeRunner().preflight(ws.computeTargets.get('local')!, cancelled.signal))
        .rejects.toMatchObject({ name: 'AbortError' })
      await expect(service.launchRun({
        objectId: 'missing-object', topicId: 't1', targetId: 'local', label: 'x', role: 'main',
        command: { executable: 'python', args: [] },
      }, cancelled.signal)).rejects.toMatchObject({ name: 'AbortError' })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('lists only resolvable credential names and rejects a cancelled credential probe', async () => {
    const { ctx, ws, service } = await setupWorkspace()
    const cancelled = abortError()
    const resolveCalls: string[] = []
    ctx.provide('credentials' as never, {
      resolve: async (name: string) => {
        resolveCalls.push(name)
        if (name === 'WERDEN_PROBE_CANCELLED') throw cancelled
        return name === 'WERDEN_PROBE_PRESENT' ? { value: 'probe-secret-value', source: 'file' } : undefined
      },
    } as never)
    try {
      sshTarget(ws)
      service.registerRunner(fakeSshRunner())
      const pre = await service.preflightTarget('algolab')
      expect(pre.availableSecretEnvNames).toEqual(['WERDEN_PROBE_PRESENT'])
      expect(resolveCalls).toEqual(['WERDEN_PROBE_PRESENT', 'WERDEN_PROBE_ABSENT'])

      // The credential store itself cancelled: that is not "credential absent" and must reach the caller.
      sshTarget(ws, { ...algolabPolicy, allowedSecretEnvNames: ['WERDEN_PROBE_PRESENT', 'WERDEN_PROBE_CANCELLED'] })
      await expect(service.preflightTarget('algolab')).rejects.toBe(cancelled)

      const controller = new AbortController()
      controller.abort()
      await expect(service.preflightTarget('algolab', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('rejects a credential lookup that resolves after the caller cancelled', async () => {
    const { ctx, ws, service } = await setupWorkspace()
    try {
      sshTarget(ws)
      service.registerRunner(fakeSshRunner())
      const controller = new AbortController()
      const cancelled = abortError()
      ctx.provide('credentials' as never, {
        // The store answers with a usable value, but the caller cancelled while it was working.
        resolve: async () => { controller.abort(cancelled); return { value: 'probe-secret-value' } },
      } as never)
      await expect(service.preflightTarget('algolab', controller.signal)).rejects.toBe(cancelled)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('keeps a launched run active with its GPU quota when the first status check is cancelled', async () => {
    const { ctx, ws, exp, service } = await setupWorkspace()
    const cancelled = abortError()
    let statusCalls = 0
    try {
      sshTarget(ws)
      service.registerRunner(fakeSshRunner({
        async status() {
          statusCalls += 1
          if (statusCalls === 1) throw cancelled
          return { state: 'running', pid: 1234 }
        },
      }))

      await expect(service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'algolab', runId: 'cancel-after-launch',
        label: 'Cancelled Status', role: 'sanity_check', command: { executable: 'python3', args: ['run.py'] }, gpuCount: 1,
      })).rejects.toBe(cancelled)

      const stored = service.getRun('cancel-after-launch')!
      expect(stored.state).toBe('running')
      expect(stored.finishedAt).toBeUndefined()
      expect(stored.errorTail).toBeUndefined()
      expect(stored.handle.remoteRunDir).toBe(`/wzw/hengyi_li/werden-runs/${exp.id}/cancel-after-launch`)
      // The cancelled call must not release the quota of a run that is executing on the node.
      expect(ws.managedRuns.activeReservedGpus('algolab')).toBe(1)
      await expect(service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'algolab', runId: 'second-run',
        label: 'Second', role: 'ablation', command: { executable: 'python3', args: ['run.py'] }, gpuCount: 1,
      })).rejects.toMatchObject({ code: 'POLICY_GPU_QUOTA_BUSY' })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('keeps the reservation when a start command went out but launch did not return', async () => {
    const { ctx, ws, exp, service } = await setupWorkspace()
    const cancelled = abortError()
    try {
      sshTarget(ws)
      let mode: 'cancelled' | 'running' | 'absent' | 'lost' = 'cancelled'
      let marked = 0
      service.registerRunner(fakeSshRunner({
        async launch(c, _signal, markStartIssued) {
          if (mode !== 'cancelled') {
            return { runId: c.runId, targetId: c.target.id, targetKind: 'ssh', runDir: c.runDir, remoteRunDir: c.workDir, processToken: c.processToken }
          }
          // Neither a refresh nor stop may race the in-flight launch and release its reservation.
          expect((await service.refreshRun(c.runId)).state).toBe('queued')
          expect((await service.stopRun(c.runId)).state).toBe('queued')
          expect(ws.managedRuns.activeReservedGpus('algolab')).toBe(1)
          markStartIssued?.()
          marked += 1
          throw cancelled
        },
        async stop() { return { stopped: false, state: 'lost', absent: true } },
        async status() {
          if (mode === 'absent') return { state: 'lost', errorTail: '远端 status.json 缺失', absent: true }
          return mode === 'lost' ? { state: 'lost', errorTail: '远端未启动任何进程，标记为 lost' } : { state: 'running', pid: 1234 }
        },
      }))

      await expect(service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'algolab', runId: 'start-unknown',
        label: 'Unknown Start', role: 'sanity_check', command: { executable: 'python3', args: ['run.py'] }, gpuCount: 1,
      })).rejects.toBe(cancelled)
      expect(marked).toBe(1)

      const stored = service.getRun('start-unknown')!
      expect(stored.state).toBe('queued')
      expect(stored.finishedAt).toBeUndefined()
      expect(stored.errorTail).toContain('未知')
      expect(stored.startOutcomeUnknownAt).toEqual(expect.any(Number))
      expect(stored.handle.remoteRunDir).toBe(`/wzw/hengyi_li/werden-runs/${exp.id}/start-unknown`)
      // Failing the run here could release the quota of a run that is executing on the node.
      expect(ws.managedRuns.activeReservedGpus('algolab')).toBe(1)

      // A target that holds no record yet proves nothing: the start command may still be on its way.
      mode = 'absent'
      expect((await service.stopRun('start-unknown')).state).toBe('queued')
      expect(service.getRun('start-unknown')!.startOutcomeUnknownAt).toBe(stored.startOutcomeUnknownAt)
      expect(ws.managedRuns.activeReservedGpus('algolab')).toBe(1)
      const pending = await service.refreshRun('start-unknown')
      expect(pending.state).toBe('queued')
      expect(pending.errorTail).toContain('启动可能仍在途中')
      expect(ws.managedRuns.activeReservedGpus('algolab')).toBe(1)

      // A later status check decides: first that the run exists, then that nothing was started after all.
      mode = 'running'
      const running = await service.refreshRun('start-unknown')
      expect(running.state).toBe('running')
      expect(running.startOutcomeUnknownAt).toBeUndefined()
      // The answer is known now, so the "please refresh" explanation must not stay on the record.
      expect(running.errorTail).toBeUndefined()
      mode = 'lost'
      expect((await service.refreshRun('start-unknown')).state).toBe('lost')
      expect(ws.managedRuns.activeReservedGpus('algolab')).toBe(0)

      // A runner that never issued a start proves that nothing was started, so the run fails and frees its quota.
      service.registerRunner(fakeSshRunner({
        async launch() { throw new Error('staging failed') },
      }))
      await expect(service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'algolab', runId: 'never-started',
        label: 'Never Started', role: 'sanity_check', command: { executable: 'python3', args: ['run.py'] }, gpuCount: 1,
      })).rejects.toThrow('staging failed')
      expect(service.getRun('never-started')!.state).toBe('failed')
      expect(ws.managedRuns.activeReservedGpus('algolab')).toBe(0)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it.each([false, true])('rejects a stale absent probe crossing the start window (newer running observation: %s)', async newer => {
    const { ctx, ws, exp, service } = await setupWorkspace()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    try {
      sshTarget(ws)
      const probe = Promise.withResolvers<void>()
      let first = true
      service.registerRunner(fakeSshRunner({
        async launch(_c, _signal, issued) { issued?.(); throw abortError() },
        async status() {
          if (!first) return { state: 'running', pid: 1234 }
          first = false
          await probe.promise
          return { state: 'lost', absent: true }
        },
      }))
      const runId = 'late-absence'
      await expect(service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'algolab', runId,
        label: 'Delayed status', role: 'sanity_check', command: { executable: 'python3', args: [] }, gpuCount: 1,
      })).rejects.toMatchObject({ name: 'AbortError' })
      const start = service.getRun(runId)!.startOutcomeUnknownAt!
      clock.mockReturnValue(start + 85_000)
      const pending = service.refreshRun(runId)
      if (newer) expect((await service.refreshRun(runId)).state).toBe('running')
      clock.mockReturnValue(start + 91_000)
      probe.resolve()
      expect((await pending).state).toBe(newer ? 'running' : 'queued')
      expect(service.getRun(runId)!.startOutcomeUnknownAt).toBe(newer ? undefined : start)
      expect(ws.managedRuns.activeReservedGpus('algolab')).toBe(1)
    } finally {
      clock.mockRestore()
      await ctx.fiber.dispose()
    }
  })

  it('releases an unknown start only once the window passed, and never on a runner that ignores the signal', async () => {
    const { ctx, ws, exp, service } = await setupWorkspace()
    const cancelled = abortError()
    try {
      sshTarget(ws)
      const launchWith = (runId: string) => service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'algolab', runId,
        label: 'Unknown Start', role: 'sanity_check', command: { executable: 'python3', args: ['run.py'] }, gpuCount: 1,
      })

      // The start command went out and the target never received a record; time is the only thing that settles it.
      service.registerRunner(fakeSshRunner({
        async launch(_c, _signal, markStartIssued) { markStartIssued?.(); throw cancelled },
        async status() { return { state: 'lost', errorTail: '远端 status.json 缺失', absent: true } },
      }))
      await expect(launchWith('absent-forever')).rejects.toBe(cancelled)
      // An older marker no longer protects the run, so the same absence now releases its quota.
      ws.managedRuns.update('absent-forever', { startOutcomeUnknownAt: Date.now() - 120_000 })
      expect((await service.refreshRun('absent-forever')).state).toBe('lost')
      expect(ws.managedRuns.activeReservedGpus('algolab')).toBe(0)

      // A runner that never looks at the signal itself must not turn a cancelled launch into a stored status.
      const controller = new AbortController()
      let statusCalls = 0
      service.registerRunner(fakeSshRunner({
        async launch(c) {
          // The caller cancels while the start call is in flight, and this runner never checks the signal.
          controller.abort(cancelled)
          return { runId: c.runId, targetId: c.target.id, targetKind: 'ssh', runDir: c.runDir, remoteRunDir: c.workDir, processToken: c.processToken }
        },
        async status() {
          statusCalls += 1
          return { state: 'running', pid: 1234 }
        },
      }))
      await expect(service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'algolab', runId: 'cancelled-after-launch',
        label: 'Cancelled After Launch', role: 'sanity_check', command: { executable: 'python3', args: ['run.py'] }, gpuCount: 1,
      }, controller.signal)).rejects.toBe(cancelled)
      expect(statusCalls).toBe(0)
      const kept = service.getRun('cancelled-after-launch')!
      expect(kept.state).toBe('running')
      expect(kept.startOutcomeUnknownAt).toBeUndefined()
      expect(ws.managedRuns.activeReservedGpus('algolab')).toBe(1)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('keeps a run active when stop is not confirmed, and only writes terminal facts once it is', async () => {
    const { ctx, ws, exp, service } = await setupWorkspace()
    try {
      sshTarget(ws)
      let stopResult: ComputeStopResult = {
        stopped: false, state: 'running', note: '终止信号已发送但进程未在限定时间内退出（PID 4321 仍存活）',
      }
      const disposeRunner = service.registerRunner(fakeSshRunner({
        async stop() { return stopResult },
        async status() { return { state: 'running', pid: 1234 } },
      }))

      const launched = await service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'algolab', runId: 'stop-unconfirmed',
        label: 'Stop Unconfirmed', role: 'sanity_check', command: { executable: 'python3', args: ['run.py'] }, gpuCount: 1,
      })

      const attempted = await service.stopRun(launched.runId)
      expect(attempted.state).toBe('running')
      expect(attempted.errorTail).toContain('PID 4321 仍存活')
      const stored = service.getRun(launched.runId)!
      expect(stored.state).toBe('running')
      expect(stored.finishedAt).toBeUndefined()
      // A failed stop leaves the stored record untouched, so the run's own failure reason is never overwritten.
      expect(stored.errorTail).toBeUndefined()
      expect(ws.managedRuns.activeReservedGpus('algolab')).toBe(1)

      for (const state of ['lost', 'failed', 'completed', 'stopped'] as const) {
        stopResult = { stopped: false, state }
        expect((await service.stopRun(launched.runId)).state).toBe('running')
        expect(ws.managedRuns.activeReservedGpus('algolab')).toBe(1)
      }
      // The supervisor finished the run by itself while we waited: its terminal state wins and no note replaces its reason.
      stopResult = { stopped: true, state: 'completed', note: '任务已处于终态' }
      const completed = await service.stopRun(launched.runId)
      expect(completed.state).toBe('completed')
      expect(completed.errorTail).toBeUndefined()
      expect(completed.finishedAt).toEqual(expect.any(Number))
      expect(ws.managedRuns.activeReservedGpus('algolab')).toBe(0)

      // A stale refusal cannot erase the completion that is already in the store.
      stopResult = { stopped: false, state: 'lost', note: '目标进程已退出，标记为 lost' }
      expect(await service.stopRun(launched.runId)).toEqual(completed)
      const finishedAt = completed.finishedAt

      // Unloading the runner leaves no registration behind.
      disposeRunner()
      expect(service.listRunnerKinds()).toEqual(['local'])
      expect(service.getRun(launched.runId)!.finishedAt).toBe(finishedAt)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('records the run\'s own exit facts when stop finds it already finished', async () => {
    const { ctx, ws, exp, service } = await setupWorkspace()
    try {
      sshTarget(ws)
      service.registerRunner(fakeSshRunner({
        async stop() {
          return { stopped: true, state: 'failed', note: '远端任务已处于终态', exitCode: 3, errorTail: '脚本断言失败', finishedAt: 1 }
        },
      }))
      const launched = await service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'algolab', runId: 'stop-finished',
        label: 'Already Finished', role: 'sanity_check', command: { executable: 'python3', args: ['run.py'] }, gpuCount: 1,
      })

      const finished = await service.stopRun(launched.runId)
      expect(finished.state).toBe('failed')
      expect(finished.exitCode).toBe(3)
      // The stop note never replaces the reason the run itself recorded.
      expect(finished.errorTail).toBe('脚本断言失败')
      // A remote clock may lag the local one, so an SSH run is stamped locally instead of with the remote time.
      expect(finished.finishedAt).toBeGreaterThanOrEqual(launched.createdAt)
      expect(ws.managedRuns.activeReservedGpus('algolab')).toBe(0)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('accepts a missing experiment document but refuses a corrupt one before reserving any run', async () => {
    const { ctx, ws, exp, service } = await setupWorkspace()
    try {
      sshTarget(ws)
      service.registerRunner(fakeSshRunner())
      const launch = (runId: string, role: 'main' | 'sanity_check' = 'main') => service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'algolab', runId,
        label: 'Protocol Hash', role, command: { executable: 'python3', args: ['run.py'] },
      })

      // Formal main runs require a locked protocol; sanity_check is accepted before a protocol exists.
      await expect(launch('run-main-unlocked', 'main')).rejects.toMatchObject({ code: 'PROTOCOL_NOT_LOCKED' })
      const withoutDoc = await launch('run-without-doc', 'sanity_check')
      expect(withoutDoc.protocolHash).toBeUndefined()

      // A valid locked protocol stamps its hash onto the run record and the redacted config.
      const protocolHash = 'a'.repeat(64)
      await ws.objects.writeStructuredDoc(exp.id, 'experiment', {
        schemaVersion: 1,
        protocol: {
          kind: 'exploratory',
          objective: '验证协议哈希随运行记录留存',
          variables: { independent: ['variant'], dependent: ['primary_metric'], controlled: ['seed'] },
          baselines: [],
          successAndKillCriteria: { primaryMetric: 'primary_metric', expectedDirection: 'higher', killThreshold: '待按实验方案补充' },
          lock: { locked: true, lockedAt: new Date().toISOString(), protocolHash, postLockAmendments: [] },
        },
        repoRefs: [],
        runs: [],
        resultTables: [],
        evidenceChain: {
          evalIntegrityAudit: {
            auditorAgentId: 'werden-audit-referee',
            overallStatus: 'pending',
            checks: {
              dataLeakage: { status: 'na', note: '待独立审计' },
              metricSemantics: { status: 'na', note: '待独立审计' },
              alignmentAndEdgeCases: { status: 'na', note: '待独立审计' },
              formulaVsCode: { status: 'na', note: '待独立审计' },
              conversionPenaltyChecks: [],
            },
          },
          claims: [],
          finalVerdict: { status: 'pending', summary: '实验进行中' },
        },
      }, 0)
      const withDoc = await launch('run-with-doc')
      expect(withDoc.protocolHash).toBe(protocolHash)
      expect(JSON.parse(readFileSync(join(withDoc.handle.runDir, 'config.json'), 'utf8')).protocolHash).toBe(protocolHash)

      // A corrupt document must fail loudly; silently dropping it would launch without the locked protocol hash.
      const docPath = join(ws.pathFor('objectsRoot'), exp.id, 'draft', 'experiment.json')
      writeFileSync(docPath, '{"protocol": {"lock":', 'utf8')
      await expect(launch('run-with-corrupt-doc')).rejects.toMatchObject({ code: 'INVALID_OBJECT_DOCUMENT' })
      expect(service.getRun('run-with-corrupt-doc')).toBeUndefined()

      // A document that parses but breaks the experiment contract is just as unusable: a lock without its hash,
      // a document that is not an object, and a document with a field the contract does not know.
      const invalidDocs: unknown[] = [
        { schemaVersion: 1, protocol: { kind: 'exploratory', lock: { locked: true, postLockAmendments: [] } } },
        [],
        { schemaVersion: 1, unexpectedField: true },
      ]
      for (const [index, invalid] of invalidDocs.entries()) {
        const runId = `run-with-invalid-doc-${index}`
        writeFileSync(docPath, JSON.stringify(invalid), 'utf8')
        await expect(launch(runId)).rejects.toMatchObject({ code: 'INVALID_OBJECT_DOCUMENT' })
        expect(service.getRun(runId)).toBeUndefined()
      }
      expect(service.listRuns(exp.id).map(r => r.runId).sort()).toEqual(['run-with-doc', 'run-without-doc'])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('falls back to the last metrics row when summary.json is truncated', async () => {
    const { ctx, ws, exp, service } = await setupWorkspace()
    try {
      const script = [
        "const fs = require('node:fs');",
        "fs.writeFileSync(process.env.WERDEN_METRICS_FILE, '{\"step\":1,\"train_loss\":0.8}\\n{\"step\":2,\"train_loss\":0.3}\\n');",
        "fs.writeFileSync(process.env.WERDEN_SUMMARY_FILE, '{\"headlineMetrics\": {\"val_acc\": 0.9');",
      ].join('\n')
      const wrote = await ws.objects.writeDraft(exp.id, 'truncated.cjs', script, 0)
      const launched = await service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'local', runId: 'run-truncated-summary',
        label: 'Truncated Summary', role: 'sanity_check',
        command: { executable: process.execPath, args: [], scriptPath: 'draft/truncated.cjs' },
      })
      let current = launched
      for (let i = 0; i < 40; i += 1) {
        current = await service.refreshRun(launched.runId)
        if (current.state === 'completed' || current.state === 'failed') break
        await new Promise(r => setTimeout(r, 200))
      }
      expect(current.state).toBe('completed')
      expect(current.headlineMetrics).toBeUndefined()
      // While the supervisor was still on its way out the run may have been reported active with an
      // explanation; once it has settled, that explanation must not survive on the record.
      expect(current.errorTail).toBeUndefined()

      const synced = await service.syncRunToEvidence({
        objectId: exp.id, runId: launched.runId, expectedDraftRevision: wrote.draftRevision,
      })
      expect(synced.headlineMetrics).toEqual({ train_loss: 0.3 })
      expect(synced.importedFiles).toContain('draft/results/run-truncated-summary-summary.json')

      // Stopping a run that already finished reports its own exit facts, not a stop note.
      const finished = await service.stopRun(launched.runId)
      expect(finished.state).toBe('completed')
      expect(finished.exitCode).toBe(0)
      expect(finished.errorTail).toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
    }
  }, 20_000)

  it('stops a real local run only after its processes are gone', async () => {
    const { ctx, ws, exp, service } = await setupWorkspace()
    try {
      await ws.objects.writeDraft(exp.id, 'sleep.cjs', 'setInterval(() => {}, 1000);\n', 0)
      const launched = await service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'local', runId: 'run-stop-confirmed',
        label: 'Long Sleep', role: 'sanity_check',
        command: { executable: process.execPath, args: [], scriptPath: 'draft/sleep.cjs' },
      })
      const stopped = await service.stopRun(launched.runId)
      expect(stopped.state).toBe('stopped')
      const disk = JSON.parse(readFileSync(join(launched.handle.runDir, 'status.json'), 'utf8')) as DiskStatusFile
      expect(disk.state).toBe('stopped')
      expect(disk.finishedAt).toEqual(expect.any(Number))
      // Windows: the runner writes the reason itself. Unix: the supervisor records its own, which must not be clobbered.
      expect(disk.errorTail).toBeTypeOf('string')
      const tracked = [disk.pid, disk.supervisorPid].filter((pid): pid is number => typeof pid === 'number')
      expect(tracked.length).toBeGreaterThan(0)
      // The same liveness rules the runner used, including a group that outlived its leader.
      expect(tracked.filter(isPidAlive)).toEqual([])
      expect(isProcessGroupAlive(disk.pid)).toBe(false)

      const controller = new AbortController()
      controller.abort()
      await expect(service.stopRun(launched.runId, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
      expect(service.getRun(launched.runId)!.state).toBe('stopped')
    } finally {
      await ctx.fiber.dispose()
    }
  }, 15_000)
})

describe('local supervisor credential cleanup', () => {
  /**
   * Run the supervisor source with only the spec-file removal and process control faked, so the
   * "cannot delete the credential spec" branch is reachable on every platform.
   */
  function runSupervisor(unlinkFailure: NodeJS.ErrnoException | undefined): { exitCode: number | undefined; spawned: number } {
    const runDir = tempRoot()
    writeFileSync(join(runDir, '.supervisor-spec.json'), JSON.stringify({
      executable: process.execPath, args: [], workDir: runDir, env: {}, walltimeMinutes: 1,
      processToken: 'tok-supervisor', literalSecrets: ['probe-secret-value'],
    }), 'utf8')
    const exit = new Error('process.exit')
    let exitCode: number | undefined
    let spawned = 0
    const fakeChild = { pid: 4242, stdout: { on() {} }, stderr: { on() {} }, on() {}, kill() {} }
    const sandbox = {
      Buffer,
      require: (id: string) => {
        if (id === 'node:fs') {
          return {
            readFileSync,
            writeFileSync,
            renameSync,
            createWriteStream: () => ({ write() {}, end(cb?: () => void) { cb?.() } }),
            unlinkSync: () => {
              if (!unlinkFailure) return
              throw unlinkFailure
            },
          }
        }
        if (id === 'node:child_process') {
          return { spawn: () => { spawned += 1; return fakeChild }, execFileSync: () => {} }
        }
        return nodeRequire(id)
      },
      process: {
        argv: [process.execPath, 'local-supervisor.cjs', runDir],
        pid: 4243,
        platform: process.platform,
        env: {},
        on() {},
        exit: (code: number) => { exitCode = code; throw exit },
      },
      setInterval: () => ({ unref() {} }),
      setTimeout: () => ({ unref() {} }),
      clearInterval() {},
      clearTimeout() {},
    }
    try {
      vm.runInNewContext(LOCAL_SUPERVISOR_SOURCE, sandbox)
    } catch (error) {
      if (error !== exit) throw error
    }
    return { exitCode, spawned }
  }

  /** The status file is written by the real fs into the run directory just created. */
  function lastStatus(): { state: string; errorTail?: string } {
    return JSON.parse(readFileSync(join(dirs.at(-1)!, 'status.json'), 'utf8')) as { state: string; errorTail?: string }
  }

  it('refuses to start and records a failed run when the credential spec cannot be deleted', () => {
    const result = runSupervisor(Object.assign(new Error('unlink EACCES'), { code: 'EACCES' }))
    expect(result.exitCode).toBe(1)
    expect(result.spawned).toBe(0)
    const status = lastStatus()
    expect(status.state).toBe('failed')
    expect(status.errorTail).toContain('.supervisor-spec.json')
  })

  it('starts normally when the credential spec was already removed', () => {
    const result = runSupervisor(Object.assign(new Error('unlink ENOENT'), { code: 'ENOENT' }))
    expect(result.exitCode).toBeUndefined()
    expect(result.spawned).toBe(1)
    expect(lastStatus().state).toBe('running')
  })
})
