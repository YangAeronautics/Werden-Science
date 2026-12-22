import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it } from 'vitest'
import * as workspace from '@werden-science/dsh-workspace'
import * as experiment from '@werden-science/dsh-experiment'
import * as computeSsh from '@werden-science/dsh-compute-ssh'
import type { ExperimentRunnerService } from '@werden-science/dsh-contracts'

const dirs: string[] = []
afterEach(() => {
  while (dirs.length) {
    try { rmSync(dirs.pop()!, { recursive: true, force: true }) } catch {}
  }
})

function stubAgents(ctx: Context) {
  ctx.provide('werdenAgents' as never, {
    registerSpecialistDomain: () => () => {},
    registerContextContributor: () => () => {},
    objectDecisions: { register: () => () => {} },
  } as never)
}

it('registers ssh runner dynamically when @werden-science/dsh-compute-ssh is enabled and cleanly degrades when disabled', async () => {
  const root = mkdtempSync(join(tmpdir(), 'werden-ssh-iso-'))
  dirs.push(root)
  const ctx = new Context()
  await ctx.plugin(workspace, { dataRoot: root }).await()
  stubAgents(ctx)
  await ctx.plugin(experiment).await()

  const runner = ctx.get('werdenExperimentRunner' as never) as ExperimentRunnerService
  expect(runner.listRunnerKinds()).toEqual(['local'])

  ctx.werdenWorkspace.computeTargets.upsert({
    id: 'algolab',
    label: 'ALGOLab',
    kind: 'ssh',
    hostAlias: 'ALGOLab',
    remoteBaseDir: '/wzw/hengyi_li/werden-runs',
    policy: { maxGpus: 1, allowedWorkDirs: ['/wzw/hengyi_li/werden-runs'], maxWalltimeMinutes: 60 },
  })
  // Without compute-ssh plugin, ssh preflight returns clean RUNNER_NOT_INSTALLED error
  await expect(runner.preflightTarget('algolab')).rejects.toMatchObject({ code: 'RUNNER_NOT_INSTALLED' })

  // Mount compute-ssh plugin -> ssh runner appears cleanly
  const fiber = ctx.plugin(computeSsh)
  await fiber.await()
  expect(runner.listRunnerKinds()).toEqual(['local', 'ssh'])

  // Unload compute-ssh plugin -> ssh runner cleanly deregisters while local keeps working
  await fiber.dispose()
  expect(runner.listRunnerKinds()).toEqual(['local'])

  await ctx.fiber.dispose()
})
