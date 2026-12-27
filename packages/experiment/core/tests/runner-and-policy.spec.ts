import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { redactSecretsFullLine, type ComputePolicy, type ComputeRunner, type ManagedRunRecord, type ManagedRunState } from '@werden-science/dsh-contracts'
import * as workspace from '@werden-science/dsh-workspace'
import { createEmptyExperimentDocument, transformExperiment } from '../src/engines.ts'
import { evaluateComputePolicy, LocalComputeRunner, ManagedRunService, parseMetricsJsonl, parseNvidiaSmiCsv } from '../src/index.ts'

const dirs: string[] = []
function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'werden-exp-runner-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length) {
    const dir = dirs.pop()!
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
})

describe('ComputePolicyGuard & full-line secret redaction', () => {
  const policy: ComputePolicy = {
    maxGpus: 1,
    allowedGpuIds: [4, 7],
    allowedWorkDirs: ['/wzw/hengyi_li/werden-runs'],
    readOnlyPaths: ['/wzw/shared-datasets'],
    maxWalltimeMinutes: 60,
    forbiddenPatterns: ['--destroy-all'],
    allowedSecretEnvNames: ['DEEPSEEK_API_KEY'],
  }

  it('rejects GPU count over maxGpus, disallowed GPU ids, walltime overflow, path escapes, raw shells, and disallowed secrets', () => {
    expect(() => evaluateComputePolicy(policy, {
      targetId: 'algolab', targetKind: 'ssh',
      command: { executable: 'python3', args: ['train.py'] },
      workDir: '/wzw/hengyi_li/werden-runs/obj1/r1', gpuCount: 2, walltimeMinutes: 10,
    })).toThrow(/maxGpus=1/)

    expect(() => evaluateComputePolicy(policy, {
      targetId: 'algolab', targetKind: 'ssh',
      command: { executable: 'python3', args: ['train.py'] },
      workDir: '/wzw/hengyi_li/werden-runs/obj1/r1', gpuCount: 1, requestedGpuIds: [0], walltimeMinutes: 10,
    })).toThrow(/允许列表/)

    expect(() => evaluateComputePolicy(policy, {
      targetId: 'algolab', targetKind: 'ssh',
      command: { executable: 'python3', args: ['train.py'] },
      workDir: '/wzw/hengyi_li/werden-runs/obj1/r1', gpuCount: 1, walltimeMinutes: 120,
    })).toThrow(/超过上限 60/)

    expect(() => evaluateComputePolicy(policy, {
      targetId: 'algolab', targetKind: 'ssh',
      command: { executable: 'python3', args: ['train.py'] },
      workDir: '/wzw/hengyi_li/werden-runs/../../etc', gpuCount: 0, walltimeMinutes: 10,
    })).toThrow(/父级穿越/)

    expect(() => evaluateComputePolicy(policy, {
      targetId: 'algolab', targetKind: 'ssh',
      command: { executable: 'python3', args: ['train.py'] },
      workDir: '/wzw/shared-datasets/video', gpuCount: 0, walltimeMinutes: 10,
    })).toThrow(/目录白名单/)

    expect(() => evaluateComputePolicy(policy, {
      targetId: 'algolab', targetKind: 'ssh',
      command: { executable: 'bash', args: ['-c', 'echo hi'] },
      workDir: '/wzw/hengyi_li/werden-runs/obj1/r1', gpuCount: 0, walltimeMinutes: 10,
    })).toThrow(/原始 Shell/)

    expect(() => evaluateComputePolicy(policy, {
      targetId: 'algolab', targetKind: 'ssh',
      command: { executable: 'python3', args: ['train.py', '--destroy-all'] },
      workDir: '/wzw/hengyi_li/werden-runs/obj1/r1', gpuCount: 0, walltimeMinutes: 10,
    })).toThrow(/自定义禁令/)

    expect(() => evaluateComputePolicy(policy, {
      targetId: 'algolab', targetKind: 'ssh',
      command: { executable: 'python3', args: ['train.py'] },
      workDir: '/wzw/hengyi_li/werden-runs/obj1/r1', gpuCount: 0, walltimeMinutes: 10,
      secretEnvNames: ['AWS_SECRET_ACCESS_KEY'],
    })).toThrow(/白名单/)
  })

  it('redacts secrets even past 20 KiB on a single line', () => {
    const padding = 'x'.repeat(20_000)
    const raw = `${padding} token=sk-supersecretkey1234567890 tail`
    const redacted = redactSecretsFullLine(raw, ['my-literal-secret-999'])
    expect(redacted).not.toContain('sk-supersecretkey1234567890')
    expect(redacted).toContain('[REDACTED')
  })

  it('parses nvidia-smi CSV and metrics.jsonl tolerantly', () => {
    const gpus = parseNvidiaSmiCsv('0, NVIDIA H20-3e, 143771 MiB, 124422 MiB, 96 %\n4, NVIDIA H20-3e, 143771 MiB, 67936 MiB, 0 %\n')
    expect(gpus).toHaveLength(2)
    expect(gpus[1]).toMatchObject({ index: 4, memoryFreeMb: 67936, utilizationPct: 0 })

    const rows = parseMetricsJsonl('{"step":1,"loss":0.9,"acc":0.6}\n{"step":2,"metrics":{"loss":0.4,"acc":0.85}}\n{partial')
    expect(rows).toHaveLength(2)
    expect(rows[1]!.metrics).toEqual({ loss: 0.4, acc: 0.85 })
  })
})

/** Polls refreshRun until the run reaches `state`; fails with the last observed state instead of hanging. */
async function waitForRunState(service: ManagedRunService, runId: string, state: ManagedRunState, deadlineMs = 5000): Promise<ManagedRunRecord> {
  const deadline = Date.now() + deadlineMs
  let current = await service.refreshRun(runId)
  while (current.state !== state && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 50))
    current = await service.refreshRun(runId)
  }
  if (current.state !== state) throw new Error(`run ${runId} did not reach ${state} within ${deadlineMs}ms (last state: ${current.state})`)
  return current
}

/** Real local runner whose first `queuedReads` status answers report 'queued', as a supervisor still starting would. */
function slowStartingLocalRunner(queuedReads: number): ComputeRunner {
  const real = new LocalComputeRunner()
  let reads = 0
  return {
    kind: 'local',
    preflight: (t, s) => real.preflight(t, s),
    launch: (c, s, onStart) => real.launch(c, s, onStart),
    async status(t, h, s) {
      reads += 1
      const st = await real.status(t, h, s)
      return reads <= queuedReads && st.state === 'running' ? { state: 'queued' } : st
    },
    logs: (t, h, n, s) => real.logs(t, h, n, s),
    stop: (t, h, s) => real.stop(t, h, s),
    fetchArtifact: (t, h, r, l, m, s) => real.fetchArtifact(t, h, r, l, m, s),
  }
}

describe('ManagedRunService local end-to-end, atomic GPU quota, stop, and evidence sync', () => {
  async function setupWorkspace() {
    const root = tempRoot()
    const ctx = new Context()
    await ctx.plugin(workspace, { dataRoot: root }).await()
    const ws = ctx.werdenWorkspace
    ws.upsertTopic({ id: 't1', slug: 'video-exp', title: '视频实验', phase: 'experimenting', updatedAt: Date.now() })
    const exp = await ws.createObject('experiment', 't1', { title: '训练对照实验' })
    const service = new ManagedRunService(ctx, ws)
    return { ctx, ws, exp, service }
  }

  it('runs a real local script, redacts secrets, syncs evidence idempotently, and enforces draftRevision conflict check', async () => {
    const { ctx, ws, exp, service } = await setupWorkspace()
    try {
      // Register shared external assets (model + benchmark)
      const model = ws.externalAssets.upsert({
        id: 'asset-model-demo',
        kind: 'model',
        name: 'DemoTinyNet',
        summary: '本地测试网络',
        pathsByTarget: { local: '/models/tiny' },
      })
      const bench = ws.externalAssets.upsert({
        id: 'asset-bench-demo',
        kind: 'benchmark',
        name: 'DemoBench',
        summary: '合成测试基准',
        officialMetrics: [{ name: 'val_acc', direction: 'higher_better' }],
      })

      // Write a tiny Node script into draft/ that follows File-as-Bus
      const script = [
        "const fs = require('node:fs');",
        "console.log('starting with secret=' + (process.env.DEEPSEEK_API_KEY || 'none'));",
        "console.log('CUDA_VISIBLE_DEVICES=' + process.env.CUDA_VISIBLE_DEVICES);",
        "fs.writeFileSync(process.env.WERDEN_METRICS_FILE, [",
        "  JSON.stringify({ step: 1, train_loss: 0.82, val_acc: 0.61 }),",
        "  JSON.stringify({ step: 2, train_loss: 0.35, val_acc: 0.89 }),",
        "].join('\\n') + '\\n');",
        "fs.writeFileSync(process.env.WERDEN_SUMMARY_FILE, JSON.stringify({ headlineMetrics: { val_acc: 0.89, train_loss: 0.35 } }));",
      ].join('\n')
      const wrote = await ws.objects.writeDraft(exp.id, 'train.cjs', script, 0)

      const prevKey = process.env.DEEPSEEK_API_KEY
      process.env.DEEPSEEK_API_KEY = 'sk-testsecretvalue9876543210'
      let launched
      try {
        launched = await service.launchRun({
          objectId: exp.id,
          topicId: 't1',
          targetId: 'local',
          runId: 'run-baseline-1',
          label: 'Baseline Seed 42',
          role: 'baseline',
          command: { executable: process.execPath, args: [], scriptPath: 'draft/train.cjs' },
          gpuCount: 0,
          params: { lr: 0.001, epochs: 2 },
          seed: 42,
          assetIds: [model.id, bench.id],
          secretEnvNames: ['DEEPSEEK_API_KEY'],
        })
      } finally {
        if (prevKey === undefined) delete process.env.DEEPSEEK_API_KEY
        else process.env.DEEPSEEK_API_KEY = prevKey
      }

      // Wait up to 8s for child process completion
      let current = launched
      for (let i = 0; i < 40; i += 1) {
        current = await service.refreshRun(launched.runId)
        if (current.state === 'completed' || current.state === 'failed') break
        await new Promise(r => setTimeout(r, 200))
      }
      expect(current.state).toBe('completed')
      expect(current.headlineMetrics).toMatchObject({ val_acc: 0.89, train_loss: 0.35 })

      const logs = await service.readRunLogs(launched.runId, 100, true)
      expect(logs.stdoutTail).not.toContain('sk-testsecretvalue9876543210')
      expect(logs.stdoutTail).toContain('[REDACTED]')
      expect(logs.stdoutTail).toContain('CUDA_VISIBLE_DEVICES=')
      expect(logs.metrics).toHaveLength(2)

      // Stale revision must be rejected
      await expect(service.syncRunToEvidence({
        objectId: exp.id,
        runId: launched.runId,
        expectedDraftRevision: 0,
      })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })

      // Valid revision imports bounded evidence + result table + experiment.json
      const synced = await service.syncRunToEvidence({
        objectId: exp.id,
        runId: launched.runId,
        expectedDraftRevision: wrote.draftRevision,
      })
      expect(synced.tableId).toBe('tbl-run-baseline-1')
      expect(synced.importedFiles).toContain('draft/results/run-baseline-1-metrics.csv')

      const doc = JSON.parse(await ws.objects.read(exp.id, 'experiment.json'))
      expect(doc.runs).toHaveLength(1)
      expect(doc.runs[0].runId).toBe('run-baseline-1')
      expect(doc.resultTables).toHaveLength(1)
      expect(doc.protocol.linkedAssetIds).toEqual([model.id, bench.id])

      // Idempotent re-sync updates same runId/tableId without duplicating rows
      const syncedAgain = await service.syncRunToEvidence({
        objectId: exp.id,
        runId: launched.runId,
        expectedDraftRevision: synced.draftRevision,
      })
      const doc2 = JSON.parse(await ws.objects.read(exp.id, 'experiment.json'))
      expect(doc2.runs).toHaveLength(1)
      expect(doc2.resultTables).toHaveLength(1)
      expect(syncedAgain.draftRevision).toBeGreaterThan(synced.draftRevision)
    } finally {
      await ctx.fiber.dispose()
    }
  }, 20_000)

  it('enforces target-wide aggregate GPU quota (blocking simultaneous second 1-GPU launch when maxGpus=1)', async () => {
    const { ctx, ws, exp, service } = await setupWorkspace()
    try {
      ws.computeTargets.upsert({
        id: 'algolab',
        label: 'ALGOLab 8xH20 (限1卡)',
        kind: 'ssh',
        hostAlias: 'ALGOLab',
        remoteBaseDir: '/wzw/hengyi_li/werden-runs',
        pythonBin: 'python3',
        policy: {
          maxGpus: 1,
          allowedWorkDirs: ['/wzw/hengyi_li/werden-runs'],
          maxWalltimeMinutes: 120,
        },
      })

      const fakeSsh: ComputeRunner = {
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
          return { runId: c.runId, targetId: c.target.id, targetKind: 'ssh', runDir: c.runDir, remoteRunDir: c.workDir, processToken: c.processToken, tmuxSession: `werden_${c.runId}` }
        },
        async status() { return { state: 'running', pid: 1234 } },
        async logs(_t, h) { return { runId: h.runId, stdoutTail: '', totalLines: 0, metrics: [] } },
        async stop() { return { stopped: true, state: 'stopped' } },
        async fetchArtifact() { return { bytes: 0 } },
      }
      service.registerRunner(fakeSsh)

      await expect(service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'algolab', runId: 'gpu-run-1',
        label: 'Premature run', role: 'main', command: { executable: 'python3', args: ['run.py'] },
      })).rejects.toMatchObject({ code: 'PROTOCOL_NOT_LOCKED' })
      const locked = await transformExperiment('lock_protocol', createEmptyExperimentDocument(),
        { protocol: { objective: 'Measure GPU throughput' } }, async () => Buffer.alloc(0))
      await ws.objects.writeStructuredDoc(exp.id, 'experiment', locked, exp.draftRevision)
      const first = await service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'algolab', runId: 'gpu-run-1',
        label: 'First 1-GPU Run', role: 'main',
        command: { executable: 'python3', args: ['run.py'] },
        gpuCount: 1,
      })
      expect(first.allocatedGpuIds).toEqual([7]) // picked highest free memory idle GPU

      // Second simultaneous 1-GPU launch must be blocked by target-wide maxGpus=1 quota!
      await expect(service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'algolab', runId: 'gpu-run-2',
        label: 'Second 1-GPU Run', role: 'ablation',
        command: { executable: 'python3', args: ['run.py'] },
        gpuCount: 1,
      })).rejects.toMatchObject({ code: 'POLICY_GPU_QUOTA_BUSY' })

      // Stopping first run releases quota so second run can start!
      await service.stopRun(first.runId)
      const second = await service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'algolab', runId: 'gpu-run-2',
        label: 'Second 1-GPU Run', role: 'ablation',
        command: { executable: 'python3', args: ['run.py'] },
        gpuCount: 1,
      })
      expect(second.state).toBe('running')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('stops a long-running local process cleanly', async () => {
    const { ctx, ws, exp, service } = await setupWorkspace()
    try {
      await ws.objects.writeDraft(exp.id, 'sleep.cjs', 'setInterval(() => {}, 1000);\n', 0)
      const launched = await service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'local', runId: 'run-stop-test',
        label: 'Long Sleep', role: 'sanity_check',
        command: { executable: process.execPath, args: [], scriptPath: 'draft/sleep.cjs' },
        gpuCount: 0,
      })
      // The local runner waits at most 1.5s for the supervisor's first status, so under load launchRun can
      // truthfully return 'queued'. Stopping needs a run that is actually executing, so wait for that state.
      const running = await waitForRunState(service, launched.runId, 'running')
      expect(running.state).toBe('running')
      const stopped = await service.stopRun(launched.runId)
      expect(stopped.state).toBe('stopped')
    } finally {
      await ctx.fiber.dispose()
    }
  }, 15_000)

  // Independent of the stop scenario above: on Windows each stop spends ~2.5s in taskkill, and sharing one
  // 15s budget with a second process start made the pair exceed it under full-gate load.
  it('refuses stop if processToken is tampered and marks the run lost', async () => {
    const { ctx, exp, service } = await setupWorkspace()
    try {
      // Simulate tampered status.json token -> runner must mark lost and refuse killing unrelated PID.
      // The scenario needs a ledger record that is still active when the tampered status is read: refreshRun
      // deliberately keeps a settled non-lost record (run-service.ts terminal guard). A child that exits at once
      // lets launchRun's own status probe store 'completed' on a fast host, so this child waits for a release file.
      const releaseDir = tempRoot()
      const releasePath = join(releaseDir, 'release')
      const launched2 = await service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'local', runId: 'run-token-test',
        label: 'Token Check', role: 'sanity_check',
        command: {
          executable: process.execPath,
          args: ['-e', "const fs=require('fs');const p=process.argv[1];const t=setInterval(()=>{if(fs.existsSync(p)){clearInterval(t);process.exit(0)}},20)", releasePath],
        },
        gpuCount: 0,
      })
      const active = await waitForRunState(service, launched2.runId, 'running')
      expect(active.state).toBe('running')
      const tamperStatusPath = join(launched2.handle.runDir, 'status.json')
      // Release the child, then wait for the supervisor's own terminal write before tampering; otherwise that write
      // (or a heartbeat) can restore the original token between writeFileSync and refreshRun. Nothing refreshes the
      // ledger meanwhile, so it stays 'running' while the disk settles.
      writeFileSync(releasePath, '1', 'utf8')
      const terminalDeadline = Date.now() + 8000
      let diskState: string | undefined
      while (Date.now() < terminalDeadline) {
        try {
          diskState = (JSON.parse(readFileSync(tamperStatusPath, 'utf8')) as { state?: string }).state
        } catch (error) {
          void error
        }
        if (diskState === 'completed' || diskState === 'failed' || diskState === 'stopped' || diskState === 'lost') break
        await new Promise(resolve => setTimeout(resolve, 25))
      }
      expect(['completed', 'failed', 'stopped', 'lost']).toContain(diskState)
      expect(service.getRun(launched2.runId)?.state).toBe('running')
      writeFileSync(tamperStatusPath, JSON.stringify({
        state: 'running', pid: 999999, supervisorPid: 999998, processToken: 'wrong-token',
      }), 'utf8')
      const check = await service.refreshRun(launched2.runId)
      expect(check.state).toBe('lost')
    } finally {
      await ctx.fiber.dispose()
    }
  }, 15_000)

  it('waits for a run that launchRun reported as queued (slow supervisor start) before stopping it', async () => {
    const { ctx, ws, exp, service } = await setupWorkspace()
    try {
      service.registerRunner(slowStartingLocalRunner(3))
      await ws.objects.writeDraft(exp.id, 'sleep.cjs', 'setInterval(() => {}, 1000);\n', 0)
      const launched = await service.launchRun({
        objectId: exp.id, topicId: 't1', targetId: 'local', runId: 'run-slow-start',
        label: 'Slow Start', role: 'sanity_check',
        command: { executable: process.execPath, args: [], scriptPath: 'draft/sleep.cjs' },
        gpuCount: 0,
      })
      // Reproduces the gate failure mode: the first status after launch is still 'queued'.
      expect(launched.state).toBe('queued')
      const running = await waitForRunState(service, launched.runId, 'running')
      expect(running.state).toBe('running')
      const stopped = await service.stopRun(launched.runId)
      expect(stopped.state).toBe('stopped')
    } finally {
      await ctx.fiber.dispose()
    }
  }, 15_000)
})
