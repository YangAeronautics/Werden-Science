import { expect, expectTypeOf, it } from 'vitest'
import {
  COMPUTE_TARGET_KINDS,
  MANAGED_RUN_ROLES,
  MANAGED_RUN_STATES,
  redactSecretsFullLine,
  type ComputeRunner,
  type ComputeStatusResult,
  type ComputeStopResult,
  type ManagedRunRecord,
  type ManagedRunState,
} from '../src/index.ts'

it('freezes the managed run vocabulary that stores, runners and the bridge all share', () => {
  expect(MANAGED_RUN_STATES).toEqual(['queued', 'running', 'completed', 'failed', 'stopped', 'lost'])
  expect(Object.isFrozen(MANAGED_RUN_STATES)).toBe(true)
  expect(COMPUTE_TARGET_KINDS).toEqual(['local', 'ssh'])
  expect(Object.isFrozen(COMPUTE_TARGET_KINDS)).toBe(true)
  expect(MANAGED_RUN_ROLES).toContain('sanity_check')
  expectTypeOf<ManagedRunState>().toEqualTypeOf<'queued' | 'running' | 'completed' | 'failed' | 'stopped' | 'lost'>()
})

it('lets a stop result carry the run\'s own exit facts next to the stop verdict', () => {
  expectTypeOf<ComputeStopResult['stopped']>().toEqualTypeOf<boolean>()
  expectTypeOf<ComputeStopResult['absent']>().toEqualTypeOf<boolean | undefined>()
  expectTypeOf<ComputeStopResult['state']>().toEqualTypeOf<ManagedRunState>()
  expectTypeOf<ComputeStopResult['note']>().toEqualTypeOf<string | undefined>()
  // A run that ended by itself has an exit code (possibly null) and its own reason, which a stop note must not replace.
  expectTypeOf<ComputeStopResult['exitCode']>().toEqualTypeOf<number | null | undefined>()
  expectTypeOf<ComputeStopResult['errorTail']>().toEqualTypeOf<string | undefined>()
  expectTypeOf<ComputeStopResult['finishedAt']>().toEqualTypeOf<number | undefined>()
  expectTypeOf<ComputeStopResult>().toMatchTypeOf<{ readonly stopped: boolean; readonly state: ManagedRunState }>()
})

it('threads cancellation through every runner operation and marks an issued start', () => {
  type Runner = ComputeRunner
  expectTypeOf<Parameters<Runner['preflight']>[1]>().toEqualTypeOf<AbortSignal | undefined>()
  expectTypeOf<Parameters<Runner['launch']>[1]>().toEqualTypeOf<AbortSignal | undefined>()
  expectTypeOf<Parameters<Runner['launch']>[2]>().toEqualTypeOf<(() => void) | undefined>()
  expectTypeOf<Parameters<Runner['status']>[2]>().toEqualTypeOf<AbortSignal | undefined>()
  expectTypeOf<Parameters<Runner['logs']>[3]>().toEqualTypeOf<AbortSignal | undefined>()
  expectTypeOf<Parameters<Runner['stop']>[2]>().toEqualTypeOf<AbortSignal | undefined>()
  expectTypeOf<Parameters<Runner['fetchArtifact']>[5]>().toEqualTypeOf<AbortSignal | undefined>()
  expectTypeOf<ReturnType<Runner['stop']>>().toEqualTypeOf<Promise<ComputeStopResult>>()
  expectTypeOf<ReturnType<Runner['status']>>().toEqualTypeOf<Promise<ComputeStatusResult>>()

  // A status check must be able to say "the target holds no record", as opposed to "the record says lost".
  expectTypeOf<ComputeStatusResult['absent']>().toEqualTypeOf<boolean | undefined>()
  // A start whose call never returned is remembered on the record, so a later check knows the answer is open.
  expectTypeOf<ManagedRunRecord['startOutcomeUnknownAt']>().toEqualTypeOf<number | undefined>()

  // A runner that never observes the marker is still a valid implementation: a rejection then proves nothing started.
  const minimal: Runner = {
    kind: 'local',
    async preflight(target) {
      return { targetId: target.id, kind: 'local', reachable: true, gpus: [], policy: target.policy, activeReservedGpus: 0, availableQuotaGpus: target.policy.maxGpus }
    },
    async launch(ctx) {
      return { runId: ctx.runId, targetId: ctx.target.id, targetKind: 'local', runDir: ctx.runDir, processToken: ctx.processToken }
    },
    async status() { return { state: 'running' } },
    async logs(_target, handle) { return { runId: handle.runId, stdoutTail: '', totalLines: 0, metrics: [] } },
    async stop() { return { stopped: false, state: 'running', note: 'still alive' } },
    async fetchArtifact() { return { bytes: 0 } },
  }
  expect(minimal.kind).toBe('local')
})

it('redacts literal and pattern secrets on a full line without truncating it', () => {
  const padded = 'x'.repeat(20_000)
  const raw = `${padded} token=sk-abcdefghijklmnopqrstuvwxyz1234 literal=my-literal-secret-999`
  const redacted = redactSecretsFullLine(raw, ['my-literal-secret-999'])
  expect(redacted).not.toContain('sk-abcdefghijklmnopqrstuvwxyz1234')
  expect(redacted).not.toContain('my-literal-secret-999')
  expect(redacted.length).toBeGreaterThan(20_000)
})
